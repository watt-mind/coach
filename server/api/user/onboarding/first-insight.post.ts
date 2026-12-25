import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { startFirstInsight } from '../../../utils/first-insight'

defineRouteMeta({
  openAPI: {
    tags: ['User'],
    summary: 'Start the first insight',
    description:
      'Starts the first athlete profile of a new athlete when there are workouts to describe. Does nothing otherwise.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              retry: { type: 'boolean', description: 'Also start when an earlier one has failed' }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'How far the first insight is',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { insightState: { type: 'string' } }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Not available while acting as an athlete' },
      429: { description: 'Quota exceeded' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'], { allowOAuth: 'official' })
  // A coach looking at an athlete's Today page must not spend the athlete's quota.
  rejectWhileActingAsAthlete(event.context.session)

  const body = await readBody(event).catch(() => null)

  return { insightState: await startFirstInsight(user.id, { retry: body?.retry === true }) }
})
