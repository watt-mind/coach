import { z } from 'zod/v3'
import { getServerSession } from '../../utils/session'
import { eventRepository } from '../../utils/repositories/eventRepository'
import { syncEventToIntervals } from '../../utils/intervals-sync'
import { parseEventEndDate } from '../../utils/event-schedule'
import { prisma } from '../../utils/db'
import { keepGoalDeadlines } from '../../utils/goal-deadlines'

const eventSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  date: z.string(),
  endDate: z.string().nullable().optional(),
  startTime: z.string().optional(),
  type: z.string().optional(),
  subType: z.string().optional(),
  priority: z.enum(['A', 'B', 'C']).or(z.literal('')).nullable().optional(),
  isVirtual: z.boolean().default(false),
  isPublic: z.boolean().default(false),
  country: z.string().optional(),
  city: z.string().optional(),
  location: z.string().optional(),
  websiteUrl: z.string().url().optional().or(z.literal('')),
  distance: z.number().nullable().optional(),
  elevation: z.number().nullable().optional(),
  expectedDuration: z.number().nullable().optional(),
  terrain: z.string().optional(),
  goalIds: z.array(z.string()).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) throw createError({ statusCode: 401, message: 'Unauthorized' })

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing event ID' })

  const body = await readBody(event)
  const result = eventSchema.safeParse(body)

  if (!result.success) {
    throw createError({ statusCode: 400, message: 'Invalid input', data: result.error.issues })
  }

  const userId = (session.user as any).id

  const date = new Date(result.data.date)
  const endDate = parseEventEndDate(date, result.data.endDate)

  try {
    // 1. Fetch integration
    const integration = await prisma.integration.findFirst({
      where: { userId, provider: 'intervals' }
    })

    // 2. Update local event
    const updatedEvent = await keepGoalDeadlines(
      userId,
      { id },
      () =>
        eventRepository.update(id, userId, {
          ...result.data,
          priority: result.data.priority || null,
          date,
          endDate,
          syncStatus: integration ? 'PENDING' : 'LOCAL_ONLY'
        }),
      prisma,
      result.data.goalIds
    )

    let finalEvent = updatedEvent

    // 3. Sync if needed
    if (integration && updatedEvent.externalId && updatedEvent.source === 'intervals') {
      const syncResult = await syncEventToIntervals('UPDATE', updatedEvent, userId)
      if (syncResult.synced) {
        finalEvent = await eventRepository.update(id, userId, {
          syncStatus: 'SYNCED'
        })
      }
    }

    return { success: true, event: finalEvent }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    if (error?.message?.includes('Not authorized')) {
      throw createError({ statusCode: 403, message: error.message })
    }
    console.error('Failed to update event:', error)
    throw createError({ statusCode: 500, message: 'Failed to update event' })
  }
})
