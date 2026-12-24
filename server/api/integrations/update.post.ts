import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { DELETED_SPORT_PROFILES_KEY } from '../../utils/deleted-sport-profiles'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Update integration settings',
    description: 'Updates settings for a specific integration (e.g., toggling workout ingestion).',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['provider'],
            properties: {
              provider: { type: 'string' },
              ingestWorkouts: { type: 'boolean' }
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
                integration: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    provider: { type: 'string' },
                    ingestWorkouts: { type: 'boolean' }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Integration not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const body = await readBody(event)
  const { provider } = body

  if (!provider) {
    throw createError({
      statusCode: 400,
      message: 'Provider is required'
    })
  }

  // Settings are replaced as a whole, so carry over what the server itself keeps there.
  let settings = body.settings
  if (settings) {
    const current = await prisma.integration.findUnique({
      where: { userId_provider: { userId: (session.user as any).id, provider } },
      select: { settings: true }
    })
    const deleted = (current?.settings as Record<string, any> | null)?.[DELETED_SPORT_PROFILES_KEY]
    if (deleted) settings = { ...settings, [DELETED_SPORT_PROFILES_KEY]: deleted }
  }

  const integration = await prisma.integration.update({
    where: {
      userId_provider: {
        userId: (session.user as any).id,
        provider
      }
    },
    data: {
      ingestWorkouts: body.ingestWorkouts,
      settings
    },
    select: {
      id: true,
      provider: true,
      ingestWorkouts: true,
      settings: true
    }
  })

  return {
    success: true,
    integration
  }
})
