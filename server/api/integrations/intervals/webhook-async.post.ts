import { z } from 'zod'
import { webhookQueue } from '../../../utils/queue'
import { logWebhookRequest } from '../../../utils/webhook-logger'
import { formatErrorMessage } from '../../../utils/log-format'
import { isValidIntervalsWebhookSecret } from '../../../utils/intervals-webhook-auth'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Intervals.icu async webhook',
    description:
      'Handles incoming webhook notifications from Intervals.icu asynchronously via Redis queue.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              secret: { type: 'string' },
              events: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    athlete_id: { type: 'string' },
                    type: { type: 'string' },
                    timestamp: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      }
    },
    responses: {
      200: { description: 'OK' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const headers = getRequestHeaders(event)

  if (!body || !isValidIntervalsWebhookSecret(body.secret)) {
    console.warn('[Intervals Webhook Async] Unauthorized or missing secret')
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized: Invalid secret'
    })
  }

  const { secret: _, ...payload } = body

  try {
    // Enqueue the entire bulk request for the worker to handle logging and splitting
    await webhookQueue.add('intervals-webhook-bulk', {
      provider: 'intervals-bulk',
      payload,
      headers
    })
  } catch (error: unknown) {
    const events = payload.events || []
    console.error(
      `[Intervals Webhook Async] Failed to queue bulk request (${events.length} events): ${formatErrorMessage(error)}`
    )

    // When Redis is full or unavailable, persist to SQL so the worker poller can retry later.
    const logged = await logWebhookRequest({
      provider: 'intervals',
      eventType: events[0]?.type || 'UNKNOWN',
      payload,
      headers,
      status: 'PENDING',
      error: error instanceof Error ? error.message : String(error)
    })

    // Only acknowledge a stored event, so that Intervals.icu sends the others again
    if (!logged) {
      throw createError({ statusCode: 503, statusMessage: 'Event not stored' })
    }
  }

  return 'OK'
})
