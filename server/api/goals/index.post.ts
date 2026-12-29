import { eventLastDay } from '../../../shared/event-dates'
import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { createEventForUser, updateEventForUser } from '../../utils/event-service'
import { readEventDay } from '../../utils/event-schedule'
import { assertPossibleGoal } from '../../utils/goal-errors'
import { applyGoalRaceType } from '../../utils/goal-race-type'
import { refreshStoredFuelingPlans } from '../../utils/nutrition/refresh-stored-fueling'
import { getUserTimezone, toStoredDay } from '../../utils/date'
import { processQueuedRemovals } from '../../utils/planned-workout-service'
import { clearNewRaceDays } from '../../utils/race-day-sessions'
import { eventRepository } from '../../utils/repositories/eventRepository'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'
import type { Prisma } from '@prisma/client'

defineRouteMeta({
  // ... (omitting openAPI for brevity)
  openAPI: {
    tags: ['Goals'],
    summary: 'Create goal',
    description: 'Creates a new goal for the authenticated user.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['type', 'title'],
            properties: {
              id: {
                type: 'string',
                format: 'uuid',
                description:
                  'Optional id chosen by the client. Sending the same one again does not create another goal. It updates the goal only if nothing has changed it since it was created.'
              },
              type: {
                type: 'string',
                enum: ['BODY_COMPOSITION', 'EVENT', 'PERFORMANCE', 'CONSISTENCY']
              },
              title: { type: 'string' },
              description: { type: 'string' },
              targetDate: { type: 'string', format: 'date-time' },
              eventDate: { type: 'string', format: 'date-time' },
              eventType: { type: 'string' },
              raceTypeChosen: {
                type: 'boolean',
                description:
                  'The athlete picked eventType. Without it, the linked event keeps its sport.'
              },
              metric: { type: 'string' },
              targetValue: { type: 'number' },
              startValue: { type: 'number' },
              currentValue: { type: 'number' },
              priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
              aiContext: { type: 'string' },
              distance: { type: 'number' },
              elevation: { type: 'number' },
              duration: { type: 'number' },
              terrain: { type: 'string' },
              phase: { type: 'string' }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                goal: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      403: { description: 'The id belongs to a goal of another athlete' }
    }
  }
})

const goalSchema = z.object({
  // Chosen by the client, so that a repeated request finds the goal it has already created.
  id: z.string().uuid().optional().catch(undefined),
  type: z.enum(['BODY_COMPOSITION', 'EVENT', 'PERFORMANCE', 'CONSISTENCY']),
  title: z.string().trim(),
  description: z.string().optional(),
  targetDate: z
    .string()
    .refine((value) => !value || !Number.isNaN(new Date(value).getTime()), 'Invalid date')
    .optional(), // ISO string
  eventDate: z.string().optional(), // Added for other goals
  eventType: z.string().optional(), // Added for other goals
  raceTypeChosen: z.boolean().optional(),
  metric: z.string().optional(),
  targetValue: z.number().optional(),
  startValue: z.number().optional(),
  currentValue: z.number().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  aiContext: z.string().optional(),
  distance: z.number().optional(), // Keep for Performance goals
  elevation: z.number().optional(), // Keep for Performance goals
  duration: z.number().optional(), // Keep for Performance goals
  terrain: z.string().optional(),
  phase: z.string().optional(),
  eventIds: z.array(z.string()).optional(), // Multiple events
  eventId: z.string().optional(), // Single event (backward compat)
  eventData: z
    .object({
      externalId: z.string().optional(),
      source: z.string().optional(),
      title: z.string(),
      date: z.string(),
      type: z.string().optional(),
      subType: z.string().optional(),
      distance: z.number().optional(),
      elevation: z.number().optional(),
      expectedDuration: z.number().optional(),
      terrain: z.string().optional()
    })
    .optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const body = await readBody(event)
  const result = goalSchema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid input',
      data: result.error.issues
    })
  }

  const data = result.data

  const raceDay = data.eventData && (await readEventDay(user.id, data.eventData.date))
  const timezone = data.targetDate || data.eventDate ? await getUserTimezone(user.id) : 'UTC'
  const finalTargetDate = data.targetDate ? toStoredDay(new Date(data.targetDate), timezone) : null
  assertPossibleGoal({ ...data, targetDate: finalTargetDate?.toISOString().slice(0, 10) }, timezone)

  // Consistency Check: Event driven goals must have at least one event
  const hasEventIds = (data.eventIds && data.eventIds.length > 0) || !!data.eventId
  const hasEventData = !!data.eventData

  if (data.type === 'EVENT' && !hasEventIds && !hasEventData) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Event driven goals must have at least one event attached.'
    })
  }

  const findCreatedGoal = async (id: string) => {
    const goal = await prisma.goal.findUnique({ where: { id } })
    if (goal && goal.userId !== user.id) {
      const message = 'Not authorized to edit this goal'
      throw createError({ statusCode: 403, statusMessage: message, message })
    }
    return goal
  }

  // An event created with the goal has the goal's id, so a repeated request finds this one and
  // not a race of the athlete that is linked to the goal.
  const findCreatedEvent = (id: string) =>
    prisma.event.findFirst({
      where: { id, userId: user.id },
      select: { id: true, createdAt: true }
    })

  type StoredGoal = NonNullable<Awaited<ReturnType<typeof findCreatedGoal>>>
  // Changed since it was created: the repeated request is older than the goal.
  const isEdited = (goal: StoredGoal) => goal.updatedAt?.getTime() !== goal.createdAt?.getTime()
  const answer = (goal: { id: string; title: string }) => ({
    success: true,
    goal: { id: goal.id, title: goal.title }
  })
  /** What this request does not change itself before it updates the goal. */
  const contentOf = ({ targetDate: _t, eventDate: _e, updatedAt: _u, ...content }: StoredGoal) =>
    JSON.stringify(content)

  /**
   * The day of the last of the linked races, which a new goal without a date of its own gets as its
   * deadline. It has to be possible as an entered one would be.
   */
  const checkNewDeadline = async (events: Parameters<typeof eventLastDay>[0][]) => {
    const targetDate = events.map(eventLastDay).sort().at(-1)!
    assertPossibleGoal({ ...data, targetDate }, await getUserTimezone(user.id))
  }

  try {
    // Read before the goal, so that an edit of both after this look changes the version of the race
    const createdEvent = data.id && data.eventData ? await findCreatedEvent(data.id) : null
    const createdGoal = data.id ? await findCreatedGoal(data.id) : null
    if (createdGoal && isEdited(createdGoal)) return answer(createdGoal)
    // The version of the goal that this request may overwrite
    let seenAt = createdGoal?.updatedAt

    // Handle Event creation/linkage
    const eventsToConnect: { id: string }[] = []

    // Add existing IDs
    if (data.eventIds) {
      data.eventIds.forEach((id) => eventsToConnect.push({ id }))
    }
    if (data.eventId) {
      if (!eventsToConnect.some((e) => e.id === data.eventId)) {
        eventsToConnect.push({ id: data.eventId })
      }
    }

    // Prevent IDOR: only the caller's events may be linked to their goal
    const uniqueExistingEventIds = [...new Set(eventsToConnect.map((e) => e.id))]
    if (uniqueExistingEventIds.length > 0) {
      const ownedEvents = await prisma.event.findMany({
        where: {
          id: { in: uniqueExistingEventIds },
          userId: user.id
        },
        select: { id: true }
      })

      if (ownedEvents.length !== uniqueExistingEventIds.length) {
        throw createError({
          statusCode: 403,
          statusMessage: 'Not authorized to link one or more events',
          message: 'Not authorized to link one or more events'
        })
      }
    }

    // Before a race is created for a goal that would be refused
    if (!createdGoal && !finalTargetDate && data.eventData) {
      const linkedEvents = await prisma.event.findMany({
        where: { id: { in: uniqueExistingEventIds }, userId: user.id },
        select: { date: true, endDate: true }
      })
      await checkNewDeadline([...linkedEvents, { date: raceDay!, endDate: null }])
    }

    // Create new event if provided
    if (data.eventData) {
      const { externalId, source, title, date: _date, ...details } = data.eventData
      const date = raceDay!
      let newEventId: string

      if (externalId && source) {
        const where = { userId_source_externalId: { userId: user.id, source, externalId } }
        const existing = await prisma.event.findUnique({
          where,
          select: { id: true, date: true, updatedAt: true }
        })
        const fields = { ...details, title, date }
        // Changed after the goal was saved: the repeated request is older than the race.
        const isRaceEdited = createdGoal && existing && existing.updatedAt > createdGoal.createdAt
        let cleared: Awaited<ReturnType<typeof clearNewRaceDays>> | undefined
        const eventRecord = existing
          ? isRaceEdited
            ? existing
            : // Edited since this look: the race stays as it is now.
              await updateEventForUser(user.id, existing.id, fields, existing.updatedAt).catch(
                (error: any) => {
                  if (error?.statusCode !== 409) throw error
                  return existing
                }
              )
          : await prisma.$transaction(async (tx) => {
              await lockUser(tx, user.id)
              const race = await tx.event.upsert({
                where,
                update: {},
                create: { ...fields, userId: user.id, externalId, source }
              })
              cleared = await clearNewRaceDays(tx, user.id, null, race)
              return race
            }, USER_LOCK_TRANSACTION)
        if (!existing) {
          await refreshStoredFuelingPlans(
            user.id,
            [eventRecord.date, ...(cleared?.dates ?? [])],
            'GoalEvent'
          )
          await processQueuedRemovals(cleared?.queuedRemovals ?? 0)
        }
        newEventId = eventRecord.id
      } else if (createdEvent) {
        newEventId = createdEvent.id
        const fields = {
          ...details,
          title,
          date,
          // Still as created: a third try can bring another change of the form
          updatedAt: createdEvent.createdAt
        }
        await updateEventForUser(user.id, newEventId, fields, createdEvent.createdAt).catch(
          (error: any) => {
            // Edited since: the race stays as it is now.
            if (error?.statusCode !== 409) throw error
          }
        )
      } else {
        try {
          const fields = { ...details, title, date }
          newEventId = (await createEventForUser(user.id, fields, data.id)).id
        } catch (error: any) {
          // The same request arrived twice at once, and the race was edited since.
          if (!data.id || error?.statusCode !== 409) throw error
          const existing = await findCreatedEvent(data.id)
          if (!existing) throw error
          newEventId = existing.id
        }
      }

      // A race that changed its day has moved the deadline of the goal.
      const moved = createdGoal && (await findCreatedGoal(createdGoal.id))
      if (moved && isEdited(moved)) {
        if (contentOf(moved) !== contentOf(createdGoal)) return answer(moved)
        seenAt = moved.updatedAt
      }

      if (!eventsToConnect.some((e) => e.id === newEventId)) {
        eventsToConnect.push({ id: newEventId })
      }
    }

    // Prepare Goal Data
    // We strictly avoid duplicating event data for EVENT goals
    const isEventGoal = data.type === 'EVENT'

    const goalData = {
      type: data.type,
      title: data.title,
      // null, so that a repeated request clears what the athlete has taken out since
      description: data.description ?? null,
      targetDate: finalTargetDate,

      // For EVENT goals, we do NOT set these redundant fields
      // For other goals, we allow them
      eventDate:
        isEventGoal || !data.eventDate ? null : toStoredDay(new Date(data.eventDate), timezone),
      eventType: isEventGoal ? null : data.eventType || null,
      distance: isEventGoal ? null : data.distance || null,
      elevation: isEventGoal ? null : data.elevation || null,
      duration: isEventGoal ? null : data.duration || null,
      terrain: isEventGoal ? null : data.terrain || null,

      metric: data.metric ?? null,
      targetValue: data.targetValue ?? null,
      startValue: data.startValue ?? null,
      currentValue: data.currentValue ?? data.startValue ?? null,
      priority: data.priority,
      aiContext: data.aiContext || `Goal: ${data.title}. Type: ${data.type}.`,
      phase: data.phase ?? null
    }
    /**
     * Takes the lock that moving a race takes, so that the deadline comes from the days that the
     * linked races have when they are linked. Without a date of its own, the goal gets the last one.
     */
    const lockedGoalData = async (tx: Prisma.TransactionClient, isNew = false) => {
      await lockUser(tx, user.id)
      await eventRepository.markGoalsChanged(uniqueExistingEventIds, user.id, tx)
      if (finalTargetDate || eventsToConnect.length === 0) return goalData

      const linkedEvents = await tx.event.findMany({
        where: { id: { in: eventsToConnect.map((e) => e.id) } },
        select: { date: true, endDate: true }
      })
      if (linkedEvents.length === 0) return goalData
      if (isNew) await checkNewDeadline(linkedEvents)
      // Events store their local time as UTC, so their day is the UTC one
      return { ...goalData, targetDate: new Date(linkedEvents.map(eventLastDay).sort().at(-1)!) }
    }

    /** Null when the goal was changed after `seenAt`. */
    const updateCreatedGoal = async (id: string, createdAt?: Date, seenAt?: Date) => {
      const update = prisma.$transaction(async (tx) => {
        const fields = await lockedGoalData(tx)
        return tx.goal.update({
          where: { id, userId: user.id, updatedAt: seenAt },
          data: {
            ...fields,
            // Still as created: a third try can bring another change of the form
            updatedAt: createdAt,
            // Without events in the request, keep those linked to the goal since
            events: eventsToConnect.length > 0 ? { set: eventsToConnect } : undefined
          }
        })
      }, USER_LOCK_TRANSACTION)
      return update.catch((error: any) => {
        if (error?.code === 'P2025') return null
        throw error
      })
    }

    let goal: { id: string; title: string } | null
    if (data.id && createdGoal) {
      goal = await updateCreatedGoal(data.id, createdGoal.createdAt, seenAt)
    } else {
      try {
        goal = await prisma.$transaction(async (tx) => {
          const fields = await lockedGoalData(tx, true)
          return tx.goal.create({
            data: {
              ...(data.id && { id: data.id }),
              userId: user.id,
              ...fields,
              events: eventsToConnect.length > 0 ? { connect: eventsToConnect } : undefined
            }
          })
        }, USER_LOCK_TRANSACTION)
      } catch (error: any) {
        // The same request arrived twice at once.
        if (!data.id || error?.code !== 'P2002') throw error
        const existing = await findCreatedGoal(data.id)
        if (!existing) throw error
        if (isEdited(existing)) return answer(existing)
        goal = await updateCreatedGoal(data.id, existing.createdAt, existing.updatedAt)
      }
    }
    if (!goal) {
      const edited = await findCreatedGoal(data.id!)
      if (edited) return answer(edited)
      const message = 'Goal not found'
      throw createError({ statusCode: 404, statusMessage: message, message })
    }

    if (isEventGoal && !data.eventData) {
      await applyGoalRaceType({
        userId: user.id,
        raceType: data.eventType,
        isChosen: data.raceTypeChosen,
        linkedEventIds: [...new Set(eventsToConnect.map((e) => e.id))],
        eventId: data.eventId
      })
    }

    return answer(goal)
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Error creating goal:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Internal Server Error'
    })
  }
})
