import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { availabilityRepository } from '../../utils/repositories/availabilityRepository'

const flag = z.boolean().nullish()

const availabilitySchema = z
  .array(
    z.object({
      dayOfWeek: z.number().int().min(0).max(6),
      morning: flag,
      afternoon: flag,
      evening: flag,
      preferredTypes: z.any().optional(),
      indoorOnly: flag,
      outdoorOnly: flag,
      gymAccess: flag,
      bikeAccess: flag,
      slots: z.array(z.any()).nullish(),
      notes: z.string().nullish()
    })
  )
  .refine((days) => new Set(days.map((day) => day.dayOfWeek)).size === days.length, {
    message: 'each day of the week can appear only once'
  })

defineRouteMeta({
  openAPI: {
    tags: ['Availability'],
    summary: 'Update training availability',
    description: "Updates the user's weekly training availability preferences.",
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['availability'],
            properties: {
              availability: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['dayOfWeek'],
                  properties: {
                    dayOfWeek: { type: 'integer', description: '0=Sunday, 6=Saturday' },
                    morning: { type: 'boolean' },
                    afternoon: { type: 'boolean' },
                    evening: { type: 'boolean' },
                    indoorOnly: { type: 'boolean' },
                    outdoorOnly: { type: 'boolean' },
                    bikeAccess: { type: 'boolean' },
                    gymAccess: { type: 'boolean' },
                    slots: { type: 'array', items: { type: 'object' } }
                  }
                }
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
                count: { type: 'integer' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['availability:write'])
  const userId = user.id
  const body = await readBody(event)

  // Validate input
  if (!Array.isArray(body?.availability)) {
    throw createError({
      statusCode: 400,
      message: 'Invalid request: availability must be an array'
    })
  }

  const result = availabilitySchema.safeParse(body.availability)
  if (!result.success) {
    const issue = result.error.issues[0]
    const field = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    throw createError({
      statusCode: 400,
      message: `Invalid availability: ${field}${issue?.message}`
    })
  }

  const created = await availabilityRepository.updateSchedule(userId, result.data)

  return {
    success: true,
    count: created.count
  }
})
