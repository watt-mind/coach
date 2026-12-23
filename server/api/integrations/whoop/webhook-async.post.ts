import { z } from 'zod'
import { logWebhookRequest } from '../../../utils/webhook-logger'
import { readVerifiedWhoopWebhook } from '../../../utils/whoop-webhook-auth'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Whoop async webhook',
    description:
      'Handles incoming webhook notifications from Whoop. Data is stored in SQL and processed asynchronously.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            additionalProperties: true
          }
        }
      }
    },
    responses: {
      200: { description: 'OK' },
      400: { description: 'Invalid JSON' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { body, headers } = await readVerifiedWhoopWebhook(event)

  // Log Receipt - set status to PENDING for the worker poller to pick up
  const logged = await logWebhookRequest({
    provider: 'whoop',
    eventType: body?.type || 'UNKNOWN',
    payload: body,
    headers,
    status: 'PENDING'
  })

  // Only acknowledge a stored event, so that WHOOP sends the others again
  if (!logged) {
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' })
  }

  return 'OK'
})
