import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { z } from 'zod'
import { z as zodV3 } from 'zod/v3'
import { eventLastDay } from '../../shared/event-dates'
import {
  getGoalLiveMetric,
  getWeeklyMetric,
  isActiveGoal,
  measuresSomethingElse
} from '../../shared/goal-current-value'
import { sportForRaceType } from '../../shared/race-types'
import { getUserTimezone, toStoredDay } from './date'
import { prisma } from './db'
import { readEventDay } from './event-schedule'
import {
  createEventForUser,
  createEventInTransaction,
  updateEventForUser,
  updateEventInTransaction
} from './event-service'
import { keepGoalDeadlines } from './goal-deadlines'
import { assertPossibleGoal } from './goal-errors'
import { loadGoalProfile, loadGoalWeek } from './goal-live-values'
import { applyGoalRaceType } from './goal-race-type'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'
import { processQueuedRemovals } from './planned-workout-service'
import { clearNewRaceDays } from './race-day-sessions'
import { eventRepository } from './repositories/eventRepository'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'

export const goalSchema = zodV3.object({
  // Chosen by the client, so that a repeated request finds the goal it has already created.
  id: zodV3.string().uuid().optional().catch(undefined),
  type: zodV3.enum(['BODY_COMPOSITION', 'EVENT', 'PERFORMANCE', 'CONSISTENCY']),
  title: zodV3.string().trim(),
  description: zodV3.string().optional(),
  targetDate: zodV3
    .string()
    .refine((value) => !value || !Number.isNaN(new Date(value).getTime()), 'Invalid date')
    .optional(), // ISO string
  eventDate: zodV3.string().optional(), // Added for other goals
  eventType: zodV3.string().optional(), // Added for other goals
  raceTypeChosen: zodV3.boolean().optional(),
  metric: zodV3.string().optional(),
  targetValue: zodV3.number().optional(),
  startValue: zodV3.number().optional(),
  currentValue: zodV3.number().optional(),
  priority: zodV3.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  aiContext: zodV3.string().optional(),
  distance: zodV3.number().optional(), // Keep for Performance goals
  elevation: zodV3.number().optional(), // Keep for Performance goals
  duration: zodV3.number().optional(), // Keep for Performance goals
  terrain: zodV3.string().optional(),
  phase: zodV3.string().optional(),
  eventIds: zodV3.array(zodV3.string()).optional(), // Multiple events
  eventId: zodV3.string().optional(), // Single event (backward compat)
  eventData: zodV3
    .object({
      externalId: zodV3.string().optional(),
      source: zodV3.string().optional(),
      title: zodV3.string(),
      date: zodV3.string(),
      type: zodV3.string().optional(),
      subType: zodV3.string().optional(),
      distance: zodV3.number().optional(),
      elevation: zodV3.number().optional(),
      expectedDuration: zodV3.number().optional(),
      terrain: zodV3.string().optional()
    })
    .optional()
})

const validDateInput = z
  .union([z.string(), z.date()])
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Invalid date')

const goalEventDataSchema = z.object({
  externalId: z.string().min(1).optional(),
  source: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  date: validDateInput.optional(),
  type: z.string().nullable().optional(),
  subType: z.string().nullable().optional(),
  distance: z.number().finite().nullable().optional(),
  elevation: z.number().finite().nullable().optional(),
  expectedDuration: z.number().finite().nullable().optional(),
  terrain: z.string().nullable().optional()
})

export const goalPatchSchema = z.object({
  type: z.string().optional(),
  title: z.string().trim().optional(),
  description: z.string().nullable().optional(),
  metric: z.string().nullable().optional(),
  currentValue: z.number().finite().nullable().optional(),
  targetValue: z.number().finite().nullable().optional(),
  startValue: z.number().finite().nullable().optional(),
  targetDate: validDateInput.nullable().optional(),
  eventDate: validDateInput.nullable().optional(),
  eventType: z.string().nullable().optional(),
  raceTypeChosen: z.boolean().optional(),
  raceTypeEventId: z.string().min(1).optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  aiContext: z.string().nullable().optional(),
  distance: z.number().finite().nullable().optional(),
  duration: z.number().finite().nullable().optional(),
  elevation: z.number().finite().nullable().optional(),
  phase: z.string().nullable().optional(),
  terrain: z.string().nullable().optional(),
  eventId: z.string().min(1).nullable().optional(),
  eventIds: z.array(z.string().min(1)).nullable().optional(),
  eventData: goalEventDataSchema.nullable().optional()
})

/**
 * Creates a goal, with a race of its own when the input brings one. With an `id`, a repeated request
 * finds the goal it has already created.
 */
export async function createGoalForUser(userId: string, data: zodV3.infer<typeof goalSchema>) {
  const raceDay = data.eventData && (await readEventDay(userId, data.eventData.date))
  const timezone = data.targetDate || data.eventDate ? await getUserTimezone(userId) : 'UTC'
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
    if (goal && goal.userId !== userId) {
      const message = 'Not authorized to edit this goal'
      throw createError({ statusCode: 403, statusMessage: message, message })
    }
    return goal
  }

  // An event created with the goal has the goal's id, so a repeated request finds this one and
  // not a race of the athlete that is linked to the goal.
  const findCreatedEvent = (id: string) =>
    prisma.event.findFirst({
      where: { id, userId },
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
    assertPossibleGoal({ ...data, targetDate }, await getUserTimezone(userId))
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
          userId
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
        where: { id: { in: uniqueExistingEventIds }, userId },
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
        const where = { userId_source_externalId: { userId, source, externalId } }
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
              await updateEventForUser(userId, existing.id, fields, existing.updatedAt).catch(
                (error: any) => {
                  if (error?.statusCode !== 409) throw error
                  return existing
                }
              )
          : await prisma.$transaction(async (tx) => {
              await lockUser(tx, userId)
              const race = await tx.event.upsert({
                where,
                update: {},
                create: { ...fields, userId, externalId, source }
              })
              cleared = await clearNewRaceDays(tx, userId, null, race)
              return race
            }, USER_LOCK_TRANSACTION)
        if (!existing) {
          await refreshStoredFuelingPlans(
            userId,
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
        await updateEventForUser(userId, newEventId, fields, createdEvent.createdAt).catch(
          (error: any) => {
            // Edited since: the race stays as it is now.
            if (error?.statusCode !== 409) throw error
          }
        )
      } else {
        try {
          const fields = { ...details, title, date }
          newEventId = (await createEventForUser(userId, fields, data.id)).id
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
      await lockUser(tx, userId)
      await eventRepository.markGoalsChanged(uniqueExistingEventIds, userId, tx)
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
          where: { id, userId, updatedAt: seenAt },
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
              userId,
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
        userId,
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
}

/** Refuses a goal that is gone or belongs to another athlete. */
export async function requireOwnGoal(userId: string, id: string) {
  const goal = await prisma.goal.findUnique({
    where: { id },
    include: { events: { where: { userId } } }
  })

  if (!goal) {
    throw createError({
      statusCode: 404,
      message: 'Goal not found'
    })
  }

  if (goal.userId !== userId) {
    throw createError({
      statusCode: 403,
      message: 'Not authorized to edit this goal'
    })
  }
  return goal
}

const goalChanged = () =>
  createError({
    statusCode: 409,
    message: 'This goal was changed in the meantime. Nothing was saved.'
  })

/**
 * Changes a goal and what follows from it. With `seenAt`, the `updatedAt` that the change was
 * prepared from, a goal that was changed since is refused.
 */
export async function updateGoalForUser(
  userId: string,
  id: string,
  body: z.infer<typeof goalPatchSchema>,
  seenAt?: Date
) {
  const existingGoal = await requireOwnGoal(userId, id)

  const timezone =
    body.targetDate || body.eventDate || existingGoal.targetDate
      ? await getUserTimezone(userId)
      : 'UTC'
  const storedDay = (date: Date | string) =>
    toStoredDay(new Date(date), timezone).toISOString().slice(0, 10)
  assertPossibleGoal(
    { ...body, targetDate: body.targetDate && storedDay(body.targetDate) },
    timezone,
    {
      ...existingGoal,
      targetDate: existingGoal.targetDate && storedDay(existingGoal.targetDate)
    }
  )

  // Handle Event updates
  const { eventData, eventId, eventIds } = body
  // Only editable API fields may become Prisma update data. Relations are handled below.
  const editableFields = [
    'type',
    'title',
    'description',
    'metric',
    'currentValue',
    'targetValue',
    'startValue',
    'targetDate',
    'eventDate',
    'eventType',
    'status',
    'priority',
    'aiContext',
    'distance',
    'duration',
    'elevation',
    'phase',
    'terrain'
  ] as const
  const data: any = {}
  for (const field of editableFields) {
    if (body[field] !== undefined) {
      data[field] = body[field]
    }
  }

  const requestedEventIds: string[] | null =
    eventIds && Array.isArray(eventIds) ? eventIds : eventId ? [eventId] : null

  const linkedEventIds = existingGoal.events.map((e) => e.id)
  const nextEventIds = requestedEventIds ?? linkedEventIds
  const bringsEvent = Boolean(
    eventData?.date && (eventData.title || (eventData.externalId && eventData.source))
  )
  if (
    (body.type ?? existingGoal.type) === 'EVENT' &&
    (existingGoal.type !== 'EVENT' || linkedEventIds.length > 0) &&
    nextEventIds.length === 0 &&
    !bringsEvent
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Event driven goals must have at least one event attached.'
    })
  }

  const assertRaceStillLinked = (eventIds: string[]) => {
    if (!body.raceTypeEventId || eventIds.includes(body.raceTypeEventId)) return
    const message =
      'The race of this goal has changed since you opened it. Reload the page and choose the race type again.'
    throw createError({ statusCode: 409, statusMessage: 'Conflict', message })
  }
  assertRaceStillLinked(nextEventIds)

  const nextGoal = {
    type: body.type ?? existingGoal.type,
    title: body.title ?? existingGoal.title,
    metric: body.metric === undefined ? existingGoal.metric : body.metric
  }
  const liveMetric = getGoalLiveMetric(nextGoal)
  const loadLiveValue = async () =>
    (liveMetric && (await loadGoalProfile(userId))[liveMetric]) || null
  if (measuresSomethingElse(existingGoal, nextGoal)) {
    // The values of the old metric say nothing about the new one.
    if (body.startValue === undefined)
      data.startValue = body.currentValue ?? (await loadLiveValue())
    if (body.currentValue === undefined) data.currentValue = data.startValue
  } else if (
    // A goal that ends keeps what was reached by then.
    body.currentValue === undefined &&
    isActiveGoal(existingGoal) &&
    body.status &&
    !isActiveGoal(body)
  ) {
    const weeklyMetric = getWeeklyMetric(nextGoal)
    const reached = weeklyMetric
      ? (await loadGoalWeek(userId, [nextGoal], await getUserTimezone(userId)))?.[weeklyMetric]
      : await loadLiveValue()
    if (reached != null) data.currentValue = reached
  }

  if (requestedEventIds) {
    // Prevent IDOR: only the caller's events may be linked to their goal
    const uniqueEventIds = [...new Set(requestedEventIds)]
    if (uniqueEventIds.length > 0) {
      const ownedEvents = await prisma.event.findMany({
        where: {
          id: { in: uniqueEventIds },
          userId
        },
        select: { id: true }
      })

      if (ownedEvents.length !== uniqueEventIds.length) {
        throw createError({
          statusCode: 403,
          message: 'Not authorized to link one or more events'
        })
      }
    }

    data.events = {
      set: requestedEventIds.map((id) => ({ id }))
    }
  }

  // A change of the goal's own race, saved together with the goal under its lock
  let linkedRaceChange: { eventId: string; change: Record<string, unknown> } | undefined
  // Created together with the change of the goal
  let newRace: Parameters<typeof createEventInTransaction>[2] | undefined
  if (eventData) {
    const { externalId, source, title, date: sentDate, ...details } = eventData
    const date = sentDate && (await readEventDay(userId, sentDate))
    if (externalId && source && date) {
      const where = { userId_source_externalId: { userId, source, externalId } }
      const existing = await prisma.event.findUnique({ where, select: { id: true } })
      const upsert = async (tx: Prisma.TransactionClient) =>
        tx.event.upsert({
          where,
          update: {
            title: title ?? undefined,
            date,
            endDate: await eventRepository.endAfterMove(where, date, tx),
            type: details.type,
            subType: details.subType,
            distance: details.distance,
            elevation: details.elevation,
            expectedDuration: details.expectedDuration,
            terrain: details.terrain
          },
          create: {
            userId,
            externalId,
            source,
            title: title || externalId,
            date,
            type: details.type,
            subType: details.subType,
            distance: details.distance,
            elevation: details.elevation,
            expectedDuration: details.expectedDuration,
            terrain: details.terrain
          }
        })
      let cleared: Awaited<ReturnType<typeof clearNewRaceDays>> | undefined
      const eventRecord = existing
        ? await updateEventForUser(userId, existing.id, {
            ...details,
            title,
            date
          })
        : await prisma.$transaction(async (tx) => {
            const race = await keepGoalDeadlines(
              userId,
              { source, externalId },
              () => upsert(tx),
              tx
            )
            cleared = await clearNewRaceDays(tx, userId, null, race)
            return race
          }, USER_LOCK_TRANSACTION)
      if (!existing) {
        await refreshStoredFuelingPlans(
          userId,
          [eventRecord.date, ...(cleared?.dates ?? [])],
          'GoalEvent'
        )
        await processQueuedRemovals(cleared?.queuedRemovals ?? 0)
      }
      data.events = { ...data.events, connect: { id: eventRecord.id } }
    } else if (title && date) {
      // The named event, or the only one that the goal has after this request
      const goalEventIds = [
        ...new Set(requestedEventIds ?? existingGoal.events.map((event) => event.id))
      ]
      if (eventId && !goalEventIds.includes(eventId)) {
        throw createError({
          statusCode: 400,
          message: 'eventId names an event that is not in eventIds.'
        })
      }
      const targetId = eventId || goalEventIds[0]
      if (goalEventIds.length > 1 && targetId !== eventId) {
        throw createError({
          statusCode: 400,
          message: 'Name the event to change with eventId, because the goal has several events.'
        })
      }
      if (targetId) {
        const change = { ...details, title, date }
        if (requestedEventIds) await updateEventForUser(userId, targetId, change)
        else linkedRaceChange = { eventId: targetId, change }
      } else {
        newRace = { ...details, title, date }
      }
    }
  }

  // Convert date strings to Date objects for Prisma
  for (const field of ['targetDate', 'eventDate'] as const) {
    if (data[field] && typeof data[field] === 'string') {
      data[field] = toStoredDay(new Date(data[field]), timezone)
    }
  }
  data.updatedAt = new Date()

  const changedLinks = requestedEventIds
    ? [
        ...linkedEventIds.filter((eventId) => !requestedEventIds.includes(eventId)),
        ...requestedEventIds.filter((eventId) => !linkedEventIds.includes(eventId))
      ]
    : []

  const raceType =
    (data.type ?? existingGoal.type) === 'EVENT' && !eventData && sportForRaceType(data.eventType)
      ? data.eventType
      : null

  try {
    let publishRace: (() => Promise<unknown>) | undefined
    const goal =
      data.events || raceType || linkedRaceChange || newRace
        ? await prisma.$transaction(async (tx) => {
            await lockUser(tx, userId)
            if (seenAt) {
              const current = await tx.goal.findUnique({
                where: { id },
                select: { updatedAt: true }
              })
              if (current?.updatedAt.getTime() !== seenAt.getTime()) throw goalChanged()
            }
            if (newRace) {
              const { created, finish } = await createEventInTransaction(tx, userId, newRace)
              data.events = { ...data.events, connect: { id: created.id } }
              publishRace = finish
            }
            if (linkedRaceChange) {
              // Another request may have relinked the goal since it was read.
              const current = await tx.goal.findUnique({
                where: { id },
                select: { events: { where: { userId }, select: { id: true } } }
              })
              const { eventId: raceId, change } = linkedRaceChange
              if (!current?.events.some((race) => race.id === raceId)) {
                const message =
                  'The race of this goal has changed since you opened it. Reload the page and try again.'
                throw createError({ statusCode: 409, statusMessage: 'Conflict', message })
              }
              publishRace = await updateEventInTransaction(tx, userId, raceId, change)
            }
            if (raceType) {
              let raceIds = nextEventIds
              if (!requestedEventIds) {
                // Another request may have relinked the goal since it was read.
                const current = await tx.goal.findUnique({
                  where: { id },
                  select: { events: { where: { userId }, select: { id: true } } }
                })
                raceIds = current?.events.map((e) => e.id) ?? []
                assertRaceStillLinked(raceIds)
              }
              // Before the goal writes: it locks the workout of the race ahead of the race.
              publishRace = await applyGoalRaceType({
                userId,
                raceType,
                isChosen: body.raceTypeChosen,
                linkedEventIds: raceIds,
                eventId: body.raceTypeEventId ?? eventId,
                tx
              })
            }
            if (!data.events) return tx.goal.update({ where: { id }, data })

            // Other races can bring another last day: the deadline and the plan follow, as when a
            // race is linked or moved on its own page. A deadline sent along is the athlete's own.
            await eventRepository.markGoalsChanged(changedLinks, userId, tx)
            await keepGoalDeadlines(
              userId,
              null,
              () => tx.goal.update({ where: { id }, data }),
              tx,
              [id]
            )
            const { targetDate, eventDate } = data
            return tx.goal.update({ where: { id }, data: { targetDate, eventDate } })
          }, USER_LOCK_TRANSACTION)
        : await prisma.goal.update({
            where: { id, ...(seenAt && { updatedAt: seenAt }) },
            data
          })
    await publishRace?.()

    return {
      success: true,
      goal
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    if (seenAt && error?.code === 'P2025') throw goalChanged()
    console.error('Failed to update goal:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to update goal'
    })
  }
}
