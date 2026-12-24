import { createHmac } from 'node:crypto'
import type { H3Event } from 'h3'
import { secretsMatch } from './secret-compare'
import { logWebhookRequest } from './webhook-logger'
import { logUnusualWebhookTimestamp } from './webhook-timestamp'

/**
 * Verify the WHOOP signature over the raw request body and return the parsed body.
 *
 * WHOOP signs every delivery with the client secret, whichever webhook URL it calls,
 * so all WHOOP routes share this check.
 */
export async function readVerifiedWhoopWebhook(event: H3Event) {
  const rawBody = await readRawBody(event)
  const headers = getRequestHeaders(event)
  const signature = headers['x-whoop-signature']
  const timestamp = headers['x-whoop-signature-timestamp']
  const clientSecret = process.env.WHOOP_CLIENT_SECRET

  if (!clientSecret) {
    console.error('[Whoop Webhook] Missing WHOOP_CLIENT_SECRET')
    throw createError({ statusCode: 500, statusMessage: 'Server Configuration Error' })
  }

  const reject = async (error: string) => {
    console.warn(`[Whoop Webhook] ${error}`)
    await logWebhookRequest({
      provider: 'whoop',
      eventType: 'UNKNOWN',
      headers,
      status: 'FAILED',
      error
    })
    return createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  if (!signature || !timestamp || !rawBody) {
    throw await reject('Missing signature headers')
  }

  const calculatedSignature = createHmac('sha256', clientSecret)
    .update(timestamp + rawBody)
    .digest('base64')

  if (!secretsMatch(signature, calculatedSignature)) {
    throw await reject('Invalid signature')
  }
  logUnusualWebhookTimestamp('whoop', timestamp)

  try {
    return { body: JSON.parse(rawBody), headers }
  } catch {
    console.error('[Whoop Webhook] Failed to parse JSON body')
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON' })
  }
}
