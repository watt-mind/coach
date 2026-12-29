import { z } from 'zod'
import { CONNECTED_AT_KEY } from '../../utils/activity-source-status'
import { prisma } from '../../utils/db'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { getServerSession } from '../../utils/session'
import { DELETED_SPORT_PROFILES_KEY } from '../../utils/deleted-sport-profiles'
import { lockIntegrationSettings } from '../../utils/integration-settings-write'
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

  // Where an athlete's data is sent is their own decision.
  rejectWhileActingAsAthlete(session)

  const body = (await readBody(event)) ?? {}
  const { provider } = body

  if (!provider) {
    throw createError({
      statusCode: 400,
      message: 'Provider is required'
    })
  }

  const userId = (session.user as any).id
  const sent = body.settings

  const integration = await prisma.$transaction(async (tx) => {
    // Settings are replaced as a whole, so carry over what the server itself keeps there. The copy
    // that the client read earlier can be out of date, for example from before an import ended.
    let settings = sent
    if (settings) {
      const current = await lockIntegrationSettings(tx, userId, provider)
      for (const key of [
        CONNECTED_AT_KEY,
        DELETED_SPORT_PROFILES_KEY,
        HISTORY_START_KEY,
        HISTORY_TRIES_KEY
      ]) {
        const { [key]: _sent, ...rest } = settings
        const kept = current?.[key]
        settings = kept ? { ...rest, [key]: kept } : rest
      }
    }

    return tx.integration.update({
      where: {
        userId_provider: {
          userId,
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
  })

  return {
    success: true,
    integration
  }
})
