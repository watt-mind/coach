import { requireAuth } from '../../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../../utils/acting-as-athlete'
import { oauthRepository } from '../../../../utils/repositories/oauthRepository'
import { getEffectiveUserId } from '../../../../utils/coaching'
import { prisma } from '../../../../utils/db'
import { oauthWebhookAppSuffix } from '../../../../utils/webhook-logger'

const REDACTED = '[REDACTED]'

// Every other header may carry a signature, token, cookie or address, so its value is hidden.
const VISIBLE_HEADERS = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'content-encoding',
  'content-length',
  'content-type',
  'date',
  'user-agent'
])

/** Keeps the names, and the values of the visible ones only. */
function redactValues(values: unknown, visible?: Set<string>) {
  if (!values || typeof values !== 'object') return null
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      visible?.has(name.toLowerCase()) ? value : REDACTED
    ])
  )
}

defineRouteMeta({
  openAPI: {
    tags: ['Developer'],
    summary: 'Get OAuth Application Webhook Logs',
    description: 'Returns recent webhook logs for a specific OAuth application.',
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
                  provider: { type: 'string' },
                  eventType: { type: 'string' },
                  payload: { type: 'object' },
                  headers: { type: 'object' },
                  query: { type: 'object' },
                  status: { type: 'string' },
                  error: { type: 'string' },
                  message: { type: 'string' },
                  secretStatus: { type: 'string' },
                  processedAt: { type: 'string', format: 'date-time' },
                  createdAt: { type: 'string', format: 'date-time' }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Not Found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  rejectWhileActingAsAthlete(event.context.session)
  const userId = await getEffectiveUserId(event)
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing app ID' })
  }

  const app = await oauthRepository.getApp(id)

  if (!app) {
    throw createError({ statusCode: 404, message: 'Application not found' })
  }

  // Only owner or admin can see logs
  if (app.ownerId !== userId && !user.isAdmin) {
    throw createError({
      statusCode: 403,
      message: 'You do not have permission to view logs for this application'
    })
  }

  // Fetch recent logs for this app. Rows from before the event type held the app id are left
  // out, because they only have the name, which another app can share.
  const logs = await prisma.webhookLog.findMany({
    where: {
      provider: 'oauth-generic',
      eventType: { startsWith: 'oauth:', endsWith: oauthWebhookAppSuffix(app.id) }
    },
    orderBy: {
      createdAt: 'desc'
    },
    take: 50
  })

  return logs.map((log) => ({
    ...log,
    headers: redactValues(log.headers, VISIBLE_HEADERS),
    // Apps choose their own query parameters, and the webhook secret can be one of them.
    query: redactValues(log.query)
  }))
})
