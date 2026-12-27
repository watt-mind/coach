import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { DELETED_SPORT_PROFILES_KEY } from '../../utils/deleted-sport-profiles'
import { HISTORY_START_KEY, HISTORY_TRIES_KEY } from '../../utils/sync-range'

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

  // Settings are replaced as a whole, so carry over what the server itself keeps there. The copy
  // that the client read earlier can be out of date, for example from before an import ended.
  let settings = body.settings
  if (settings) {
    const current = await prisma.integration.findUnique({
      where: { userId_provider: { userId: (session.user as any).id, provider } },
      select: { settings: true }
    })
    for (const key of [DELETED_SPORT_PROFILES_KEY, HISTORY_START_KEY, HISTORY_TRIES_KEY]) {
      const { [key]: _sent, ...rest } = settings
      const kept = (current?.settings as Record<string, any> | null)?.[key]
      settings = kept ? { ...rest, [key]: kept } : rest
    }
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
