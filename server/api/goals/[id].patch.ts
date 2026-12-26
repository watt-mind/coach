import { getRouterParam } from 'h3'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../utils/db'
import { updateEventForUser } from '../../utils/event-service'
import { assertPossibleGoal } from '../../utils/goal-errors'
import { applyGoalRaceType } from '../../utils/goal-race-type'
import { refreshStoredFuelingPlans } from '../../utils/nutrition/refresh-stored-fueling'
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
              currentValue: { type: 'number' },
              status: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'ARCHIVED'] },
              targetDate: { type: 'string', format: 'date-time' },
              targetValue: { type: 'number' },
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
                goal: { type: 'object' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Goal not found' }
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

  if (
    (body.type ?? existingGoal.type) === 'EVENT' &&
    (existingGoal.type !== 'EVENT' || existingGoal.events.length > 0) &&
    requestedEventIds?.length === 0
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Event driven goals must have at least one event attached.'
    })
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

  if (eventData) {
    const { externalId, source, title, date, ...details } = eventData
    if (externalId && source && date) {
      const where = { userId_source_externalId: { userId, source, externalId } }
      const existing = await prisma.event.findUnique({ where, select: { id: true } })
      const upsert = async (tx: Prisma.TransactionClient) =>
        tx.event.upsert({
          where,
          update: {
            title: title ?? undefined,
            date: new Date(date),
            endDate: await eventRepository.endAfterMove(where, new Date(date), tx),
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
            date: new Date(date),
            type: details.type,
            subType: details.subType,
            distance: details.distance,
            elevation: details.elevation,
            expectedDuration: details.expectedDuration,
            terrain: details.terrain
          }
        })
      const eventRecord = existing
        ? await updateEventForUser(userId, existing.id, {
            ...details,
            title,
            date: new Date(date)
          })
        : await prisma.$transaction(
            (tx) => keepGoalDeadlines(userId, { source, externalId }, () => upsert(tx), tx),
            USER_LOCK_TRANSACTION
          )
      if (!existing) await refreshStoredFuelingPlans(userId, [eventRecord.date], 'GoalEvent')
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
        await updateEventForUser(userId, targetId, {
          ...details,
          title,
          date: new Date(date)
        })
      } else {
        const eventRecord = await prisma.event.create({
          data: {
            userId,
            title,
            date: new Date(date),
            type: details.type,
            subType: details.subType,
            distance: details.distance,
            elevation: details.elevation,
            expectedDuration: details.expectedDuration,
            terrain: details.terrain
          }
        })
        await refreshStoredFuelingPlans(userId, [eventRecord.date], 'GoalEvent')
        data.events = { ...data.events, connect: { id: eventRecord.id } }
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

  const linkedEventIds = existingGoal.events.map((e) => e.id)
  const changedLinks = requestedEventIds
    ? [
        ...linkedEventIds.filter((eventId) => !requestedEventIds.includes(eventId)),
        ...requestedEventIds.filter((eventId) => !linkedEventIds.includes(eventId))
      ]
    : []

  try {
    // Other races can bring another last day: the deadline and the plan follow, as when a race is
    // linked or moved on its own page. A deadline sent along is the athlete's own.
    const goal = data.events
      ? await prisma.$transaction(async (tx) => {
          await lockUser(tx, userId)
          await eventRepository.markGoalsChanged(changedLinks, userId, tx)
          await keepGoalDeadlines(userId, null, () => tx.goal.update({ where: { id }, data }), tx, [
            id
          ])
          const { targetDate, eventDate } = data
          return tx.goal.update({ where: { id }, data: { targetDate, eventDate } })
        }, USER_LOCK_TRANSACTION)
      : await prisma.goal.update({ where: { id }, data })

    if ((data.type ?? existingGoal.type) === 'EVENT' && !eventData) {
      await applyGoalRaceType({
        userId,
        raceType: data.eventType,
        isChosen: body.raceTypeChosen,
        linkedEventIds: requestedEventIds ?? linkedEventIds,
        eventId
      })
    }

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
