import { requireAuth } from '../../utils/auth-guard'
import { oauthRepository } from '../../utils/repositories/oauthRepository'

defineRouteMeta({
  openAPI: {
    tags: ['OAuth'],
    summary: 'List Authorized Applications',
    description:
      'Returns a list of third-party applications that the user has authorized to access their data.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  app: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      name: { type: 'string' },
                      logoUrl: { type: 'string', nullable: true },
                      description: { type: 'string', nullable: true },
                      homepageUrl: { type: 'string', nullable: true }
                    }
                  },
                  scopes: { type: 'array', items: { type: 'string' } },
                  createdAt: { type: 'string', format: 'date-time' }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event, undefined, { allowOAuth: false })

  return await oauthRepository.listConsents(userId)
})
