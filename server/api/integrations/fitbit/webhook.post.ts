import { createHmac } from 'node:crypto'
import { secretsMatch } from '../../../utils/secret-compare'
import { logWebhookRequest } from '../../../utils/webhook-logger'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Fitbit webhook notification',
    description: 'Handles incoming webhook notifications from Fitbit.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                collectionType: { type: 'string' },
                date: { type: 'string' },
                ownerId: { type: 'string' },
                ownerType: { type: 'string' },
                subscriptionId: { type: 'string' }
              }
            }
          }
        }
      }
    },
    responses: {
      204: { description: 'Received' },
      404: { description: 'Not Found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const rawBody = await readRawBody(event)
  const headers = getRequestHeaders(event)
  const signature = headers['x-fitbit-signature']
  const clientSecret = process.env.FITBIT_CLIENT_SECRET

  if (!clientSecret) {
    console.error('[Fitbit Webhook] Missing FITBIT_CLIENT_SECRET')
    throw createError({ statusCode: 500, statusMessage: 'Server Configuration Error' })
  }

  if (!signature || !rawBody) {
    console.warn('[Fitbit Webhook] Missing signature headers or body')
    await logWebhookRequest({
      provider: 'fitbit',
      eventType: 'UNKNOWN',
      headers,
      status: 'FAILED',
      error: 'Missing signature headers'
    })
    throw createError({ statusCode: 404 })
  }

  // Fitbit signs the raw body with the client secret followed by an ampersand
  const calculatedSignature = createHmac('sha1', `${clientSecret}&`)
    .update(rawBody)
    .digest('base64')

  if (!secretsMatch(signature, calculatedSignature)) {
    console.warn('[Fitbit Webhook] Invalid signature')
    await logWebhookRequest({
      provider: 'fitbit',
      eventType: 'UNKNOWN',
      headers,
      status: 'FAILED',
      error: 'Invalid signature'
    })
    throw createError({ statusCode: 404 })
  }

  let body: any[]
  try {
    body = JSON.parse(rawBody)
  } catch (e) {
    console.error('[Fitbit Webhook] Failed to parse JSON body')
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON' })
  }

  // Log Receipt - set status to PENDING for the worker poller to pick up
  const logged = await logWebhookRequest({
    provider: 'fitbit',
    eventType: body[0]?.collectionType || 'UNKNOWN',
    payload: body,
    headers,
    status: 'PENDING'
  })

  // Only acknowledge a stored event, so that Fitbit sends the others again
  if (!logged) {
    throw createError({ statusCode: 503, statusMessage: 'Event not stored' })
  }

  setResponseStatus(event, 204)
  return
})
