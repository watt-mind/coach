import { requireAuth } from '../../utils/auth-guard'
import { parseAvailability } from '../../utils/availability-input'
import { availabilityRepository } from '../../utils/repositories/availabilityRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Availability'],
    summary: 'Update training availability',
    description:
      "Replaces the user's weekly training availability preferences. PATCH keeps the days left out.",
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
  const days = parseAvailability(body, await availabilityRepository.getFullSchedule(userId))

  const created = await availabilityRepository.updateSchedule(userId, days)

  return {
    success: true,
    count: created.count
  }
})
