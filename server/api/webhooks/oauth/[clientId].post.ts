import { z } from 'zod'
import {
  logWebhookRequest,
  oauthWebhookEventType,
  redactWebhookRequest
} from '../../../utils/webhook-logger'
import { prisma } from '../../../utils/db'
import { secretsMatch } from '../../../utils/secret-compare'

defineRouteMeta({
  openAPI: {
    tags: ['OAuth'],
    summary: 'Generic OAuth Webhook',
    description:
      'A generic webhook endpoint for third-party OAuth applications to push data. Captures the raw payload and associates it with the application.',
    inputSchema: [
      {
        name: 'clientId',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: { description: 'OK' },
      401: { description: 'Invalid or missing webhook secret' },
      404: { description: 'Application Not Found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const clientId = getRouterParam(event, 'clientId')
  const body = await readBody(event)
  const headers = getRequestHeaders(event)
  const query = getQuery(event)

  // 1. Identify the application
  const app = await prisma.oAuthApp.findUnique({
    where: { clientId }
  })

  if (!app) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Application not found'
    })
  }

  // 2. Check secret (required when the application has one)
  // Secret can be in header X-Webhook-Secret or in query param 'secret'
  const providedSecret = (headers['x-webhook-secret'] as string) || (query.secret as string)
  const secretMatched = app.webhookSecret && secretsMatch(providedSecret, app.webhookSecret)

  // 3. Log the request - set status to PENDING for the worker poller to pick up.
  //
  // Both worker-facing fields MUST be written in this single `create`. The
  // poller (`claimPendingWebhookLogs` in cli/worker/start.ts) atomically flips
  // PENDING -> QUEUED, and `buildWebhookJob` derives the job's `appName` from
  // `eventType` and `secretMatched` from `secretStatus`. A row created with placeholder
  // values and corrected by a follow-up `update` can be claimed in between, and
  // because the claim is atomic the wrong values are permanent - nothing
  // re-reads the row afterwards. See CW-503.
  const secretStatus = secretMatched
    ? 'SECRET_MATCHED'
    : providedSecret
      ? 'SECRET_MISMATCH'
      : 'NO_SECRET_PROVIDED'

  if (app.webhookSecret && !secretMatched) {
    // Record the attempt without its payload, headers or query, which can hold the sent secret.
    await logWebhookRequest({
      provider: `oauth-generic`,
      eventType: oauthWebhookEventType(app),
      status: 'FAILED',
      error: 'Invalid or missing webhook secret',
      secretStatus
    })
    throw createError({
      statusCode: 401,
      statusMessage: 'Invalid or missing webhook secret'
    })
  }

  const logged = await logWebhookRequest({
    provider: `oauth-generic`,
    // Metadata for the generic worker - must be final at creation time.
    eventType: oauthWebhookEventType(app),
    payload: body,
    ...redactWebhookRequest({ headers, query }),
    status: 'PENDING',
    secretStatus
  })

  // Only acknowledge a stored event, so that the app sends the others again
  if (!logged) {
    throw createError({ statusCode: 503, statusMessage: 'Event not stored' })
  }

  return {
    status: 'success',
    message: 'Data captured',
    receivedAt: new Date().toISOString(),
    secretMatched
  }
})
