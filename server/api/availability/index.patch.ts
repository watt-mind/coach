import { requireAuth } from '../../utils/auth-guard'
import { parseAvailability } from '../../utils/availability-input'
import { availabilityRepository } from '../../utils/repositories/availabilityRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Availability'],
    summary: 'Update some days of the training availability',
    description:
      "Replaces the given days of the user's training availability and keeps the others.",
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
  const days = parseAvailability(await readBody(event))

  const created = await availabilityRepository.updateDays(userId, days)

  return {
    success: true,
    count: created.count
  }
})
