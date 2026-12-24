import { z } from 'zod'
import { logWebhookRequest } from '../../../utils/webhook-logger'
import { isValidIntervalsWebhookSecret } from '../../../utils/intervals-webhook-auth'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Intervals.icu webhook',
    description:
      'Handles incoming webhook notifications from Intervals.icu for activities, calendar, and wellness updates.',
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
    console.warn('[Intervals Webhook] Unauthorized or missing secret')
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized: Invalid secret'
    })
  }

  const { secret: _, ...payload } = body

  // Log receipt - set status to PENDING for the worker to pick up
  const logged = await logWebhookRequest({
    provider: 'intervals',
    eventType: payload.events?.[0]?.type || 'UNKNOWN',
    payload,
    headers,
    status: 'PENDING'
  })

  // Only acknowledge a stored event, so that Intervals.icu sends the others again
  if (!logged) {
    throw createError({ statusCode: 503, statusMessage: 'Event not stored' })
  }

  return 'OK'
})
