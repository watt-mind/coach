import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { createEventForUser } from '../../utils/event-service'
import {
  invalidStartTime,
  parseEventEndDate,
  parseEventStartTime,
  readEventDay
} from '../../utils/event-schedule'

const eventSchema = z.object({
  // Chosen by the client, so that a repeated request finds the event it has already created.
  id: z.string().uuid().optional().catch(undefined),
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

defineRouteMeta({
  openAPI: {
    tags: ['Events'],
    summary: 'Create a new racing event',
    description: 'Creates an event for the authenticated user (session or Bearer with goal:write).',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['title', 'date'],
            properties: {
              id: {
                type: 'string',
                format: 'uuid',
                description:
                  'Optional id chosen by the client. Sending the same one again finds the event instead of creating another one, and updates it unless it was changed since (409).'
              },
              title: { type: 'string' },
              date: { type: 'string', format: 'date-time' },
              endDate: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: 'Last day of an event over several days'
              },
              priority: { type: 'string', enum: ['A', 'B', 'C'] },
              isVirtual: { type: 'boolean' },
              isPublic: { type: 'boolean' }
            }
          }
        }
      }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const body = await readBody(event)
  const result = eventSchema.safeParse(body)

  if (!result.success) {
    throw createError({ statusCode: 400, message: 'Invalid input', data: result.error.issues })
  }

  const userId = user.id

  const { id, ...input } = result.data
  const date = await readEventDay(userId, input.date)
  const endDate = parseEventEndDate(
    date,
    input.endDate && (await readEventDay(userId, input.endDate))
  )
  const startTime = input.startTime === undefined ? undefined : parseEventStartTime(input.startTime)
  if (startTime === null) throw invalidStartTime()

  try {
    const created = await createEventForUser(
      userId,
      { ...input, startTime, priority: input.priority || null, date, endDate },
      id
    )

    return { success: true, event: created }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    if (error?.message?.includes('Not authorized')) {
      throw createError({ statusCode: 403, message: error.message })
    }
    console.error('Failed to create event:', error)
    throw createError({ statusCode: 500, message: 'Failed to create event' })
  }
})
