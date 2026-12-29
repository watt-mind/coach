import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { updateEventForUser } from '../../utils/event-service'
import {
  invalidStartTime,
  parseEventEndDate,
  parseEventStartTime,
  readEventDay
} from '../../utils/event-schedule'
import { prisma } from '../../utils/db'

const eventSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  date: z.string(),
  endDate: z.string().nullable().optional(),
  startTime: z.string().optional(),
  type: z.string().optional(),
  subType: z.string().optional(),
  priority: z.enum(['A', 'B', 'C']).or(z.literal('')).nullable().optional(),
  isVirtual: z.boolean().optional(),
  isPublic: z.boolean().default(false),
  country: z.string().optional(),
  city: z.string().optional(),
  location: z.string().optional(),
  websiteUrl: z.string().url().optional().or(z.literal('')),
  distance: z.number().nullable().optional(),
  elevation: z.number().nullable().optional(),
  expectedDuration: z.number().nullable().optional(),
  terrain: z.string().optional(),
  goalIds: z.array(z.string()).optional(),
  // The version that the form was filled from. Clients that leave it out are not checked.
  updatedAt: z.string().datetime({ offset: true }).optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing event ID' })

  const body = await readBody(event)
  const result = eventSchema.safeParse(body)

  if (!result.success) {
    throw createError({ statusCode: 400, message: 'Invalid input', data: result.error.issues })
  }

  const userId = user.id

  const { updatedAt, ...input } = result.data
  const date = await readEventDay(userId, input.date)
  const endDate = parseEventEndDate(
    date,
    input.endDate && (await readEventDay(userId, input.endDate))
  )

  let { startTime } = input
  if (startTime !== undefined) {
    const parsed = parseEventStartTime(startTime)
    if (parsed === null) {
      // The forms send the stored value back, which must not block other changes
      const stored = await prisma.event.findFirst({
        where: { id, userId },
        select: { startTime: true }
      })
      if (stored?.startTime?.trim() !== startTime.trim()) throw invalidStartTime()
    } else {
      startTime = parsed
    }
  }

  try {
    const updated = await updateEventForUser(
      userId,
      id,
      {
        ...input,
        startTime,
        priority: input.priority === '' ? null : input.priority,
        date,
        endDate
      },
      updatedAt ? new Date(updatedAt) : undefined
    )

    return { success: true, event: updated }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    if (error?.message?.includes('Not authorized')) {
      throw createError({ statusCode: 403, message: error.message })
    }
    console.error('Failed to update event:', error)
    throw createError({ statusCode: 500, message: 'Failed to update event' })
  }
})
