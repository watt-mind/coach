import { getRouterParam } from 'h3'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../utils/db'
import {
  createEventInTransaction,
  updateEventForUser,
  updateEventInTransaction
} from '../../utils/event-service'
import { readEventDay } from '../../utils/event-schedule'
import { assertPossibleGoal } from '../../utils/goal-errors'
import { loadGoalProfile, loadGoalWeek } from '../../utils/goal-live-values'
import {
  getGoalLiveMetric,
  getWeeklyMetric,
  isActiveGoal,
  measuresSomethingElse
} from '../../../shared/goal-current-value'
import { applyGoalRaceType } from '../../utils/goal-race-type'
import { sportForRaceType } from '../../../shared/race-types'
import { refreshStoredFuelingPlans } from '../../utils/nutrition/refresh-stored-fueling'
import { processQueuedRemovals } from '../../utils/planned-workout-service'
import { clearNewRaceDays } from '../../utils/race-day-sessions'
import { eventRepository } from '../../utils/repositories/eventRepository'
import { keepGoalDeadlines } from '../../utils/goal-deadlines'
import { requireAuth } from '../../utils/auth-guard'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'
import { getUserTimezone, toStoredDay } from '../../utils/date'

defineRouteMeta({
  openAPI: {
    tags: ['Goals'],
    summary: 'Update goal',
    description: 'Updates a specific goal by ID.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
              metric: { type: 'string' },
              startValue: {
                type: 'number',
                description:
                  'Without it and currentValue, a goal that gets another metric starts from the value of the profile, or from none.'
              },
              currentValue: { type: 'number' },
              status: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'ARCHIVED'] },
              targetDate: { type: 'string', format: 'date-time' },
              targetValue: { type: 'number' },
              aiContext: { type: 'string' },
              distance: { type: 'number' },
              elevation: { type: 'number' },
              duration: { type: 'number' },
              terrain: { type: 'string' },
              phase: { type: 'string' },
              eventType: { type: 'string' },
              raceTypeChosen: { type: 'boolean' },
              raceTypeEventId: {
                type: 'string',
                description:
                  'The race that eventType was picked for. The update is refused with 409 when the goal is not linked to it any more.'
              }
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
                goal: { type: 'object' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Goal not found' },
      409: { description: 'The goal has other races than the client knows' }
    }
  }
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

const goalPatchSchema = z.object({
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

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])
  const userId = user.id
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Goal ID is required'
    })
  }

  // Verify the goal belongs to this user
  const existingGoal = await prisma.goal.findUnique({
    where: { id },
    include: { events: { where: { userId } } }
  })

  if (!existingGoal) {
    throw createError({
      statusCode: 404,
      message: 'Goal not found'
    })
  }

  if (existingGoal.userId !== userId) {
    throw createError({
      statusCode: 403,
      message: 'Not authorized to edit this goal'
    })
  }

  const rawBody = await readBody(event)
  const parsed = goalPatchSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: 'Invalid goal update payload'
    })
  }
  const body = parsed.data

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
        : await prisma.goal.update({ where: { id }, data })
    await publishRace?.()

    return {
      success: true,
      goal
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Failed to update goal:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to update goal'
    })
  }
})
