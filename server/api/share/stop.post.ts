import { rejectCredentialsForOthers } from '../../utils/acting-as-athlete'
import { requireAuth } from '../../utils/auth-guard'
import { SHARE_TYPES, endShareLinks, isShareType } from '../../utils/share-links'

defineRouteMeta({
  openAPI: {
    tags: ['Share'],
    summary: 'Stop sharing',
    description: 'Ends every share link of a resource. The links stop working at once.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['resourceType', 'resourceId'],
            properties: {
              resourceType: {
                type: 'string',
                enum: [
                  'WORKOUT',
                  'REPORT',
                  'NUTRITION',
                  'PLANNED_WORKOUT',
                  'TRAINING_PLAN',
                  'WELLNESS',
                  'CHAT_ROOM'
                ]
              },
              resourceId: { type: 'string' }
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
                ended: { type: 'integer', description: 'Number of links that were ended.' }
              }
            }
          }
        }
      },
      400: { description: 'Missing or unknown resource type' },
      401: { description: 'Unauthorized' },
      403: { description: 'Insufficient scope' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { resourceType, resourceId } = (await readBody(event)) ?? {}

  if (typeof resourceId !== 'string' || !resourceId || !isShareType(resourceType)) {
    throw createError({ statusCode: 400, message: 'Missing resourceType or resourceId' })
  }

  const user = await requireAuth(event, [...SHARE_TYPES[resourceType].scopes])
  rejectCredentialsForOthers(event.context?.session)

  return { ended: await endShareLinks(user.id, resourceType, resourceId) }
})
