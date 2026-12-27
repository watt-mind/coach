import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { ensureValidFitbitToken } from '../../../utils/fitbit'
import {
  getFitbitSubscriptionKey,
  unsubscribeFitbitWebhooks
} from '../../../utils/fitbit-subscriptions'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Disconnect Fitbit',
    description: 'Disconnects the Fitbit integration for the authenticated user.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                message: { type: 'string' }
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

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  try {
    const user = await prisma.user.findUnique({
      where: { email: session.user.email }
    })

    if (!user) {
      throw createError({
        statusCode: 404,
        message: 'User not found'
      })
    }

    const integration = await prisma.integration.findFirst({
      where: {
        userId: user.id,
        provider: 'fitbit'
      }
    })

    if (!integration) {
      throw createError({
        statusCode: 404,
        message: 'Fitbit integration not found'
      })
    }

    if (integration.accessToken) {
      try {
        const active = await ensureValidFitbitToken(integration).catch(() => integration)
        const settings = (integration.settings as Record<string, any> | null) || {}
        const key = getFitbitSubscriptionKey(integration)
        const { failed } = await unsubscribeFitbitWebhooks(active.accessToken, key, {
          includeLegacy: settings.webhookSubscriptionsKey !== key
        })
        if (failed.length > 0) {
          console.warn('[Fitbit Disconnect] Some webhook subscriptions remain:', failed)
        }
      } catch (unsubscribeError) {
        console.warn(
          '[Fitbit Disconnect] Failed to remove webhook subscriptions:',
          unsubscribeError
        )
      }
    }

    await prisma.integration.delete({
      where: { id: integration.id }
    })

    return {
      success: true,
      message: 'Fitbit disconnected successfully'
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Failed to disconnect Fitbit:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to disconnect Fitbit'
    })
  }
})
