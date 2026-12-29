import { z } from 'zod'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { logWebhookRequest, updateWebhookStatus } from '../../../utils/webhook-logger'
import { isWithingsWebhookVerification } from '../../../utils/withings-notifications'
// prisma is auto-imported in server routes

// One run reads every category, so repeated notifications join the waiting run. The delay must
// not be shorter than the key lifetime, or a run could miss data that arrived for it.
const SYNC_DELAY = '60s'

const DAY_MS = 24 * 60 * 60 * 1000
/** A notification is about one measurement, night or day. A longer range is cut to its last days. */
const MAX_RANGE_MS = 31 * DAY_MS

/** Withings sends dates as Unix seconds. Anything else gives an invalid date. */
function parseUnixSeconds(value: unknown): Date {
  return new Date(/^\d+$/.test(String(value)) ? Number(value) * 1000 : NaN)
}

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Withings webhook',
    description: 'Handles incoming webhook notifications from Withings.',
    requestBody: {
      content: {
        'application/x-www-form-urlencoded': {
          schema: {
            type: 'object',
            properties: {
              userid: { type: 'string' },
              appli: { type: 'string' },
              startdate: { type: 'string' },
              enddate: { type: 'string' }
            }
          }
        },
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              userid: { type: 'string' },
              appli: { type: 'string' },
              startdate: { type: 'string' },
              enddate: { type: 'string' }
            }
          }
        }
      }
    },
    responses: {
      200: { description: 'OK' },
      400: { description: 'Missing userid' }
    }
  }
})

export default defineEventHandler(async (event) => {
  // Withings sends HEAD to verify the endpoint exists
  if (event.method === 'HEAD') {
    return 'OK'
  }

  const body = await readBody(event)
  const query = getQuery(event)
  const headers = getRequestHeaders(event)

  const params = { ...query, ...(typeof body === 'object' && body != null ? body : {}) }

  // Withings sends empty-body POSTs during subscription registration (no userid)
  if (isWithingsWebhookVerification(params, headers)) {
    console.log('[Withings Webhook] Verification request acknowledged')
    await logWebhookRequest({
      provider: 'withings',
      eventType: 'VERIFY',
      payload: params,
      headers,
      status: 'PROCESSED'
    })
    return 'OK'
  }

  const { userid, startdate, enddate } = params

  const log = await logWebhookRequest({
    provider: 'withings',
    eventType: 'NOTIFICATION',
    payload: params,
    headers,
    // Handled directly in this endpoint, so the worker SQL poller must not claim it.
    status: 'PROCESSING'
  })

  console.log('[Withings Webhook] Received notification:', {
    userid,
    appli: params?.appli,
    startdate,
    enddate
  })

  if (!userid) {
    if (log) await updateWebhookStatus(log.id, 'FAILED', 'Missing userid')
    throw createError({
      statusCode: 400,
      message: 'Missing userid'
    })
  }

  const integration = await prisma.integration.findFirst({
    where: {
      provider: 'withings',
      externalUserId: userid.toString()
    }
  })

  if (!integration) {
    console.warn(`[Withings Webhook] Integration not found for external user ${userid}`)
    if (log)
      await updateWebhookStatus(
        log.id,
        'IGNORED',
        `Integration not found for external user ${userid}`
      )
    return 'OK'
  }

  const now = new Date()
  const start = startdate ? parseUnixSeconds(startdate) : new Date(now.setHours(0, 0, 0, 0))
  const end = enddate ? parseUnixSeconds(enddate) : new Date(now.setHours(23, 59, 59, 999))

  // Also false when either date is invalid
  if (!(start <= end)) {
    console.warn('[Withings Webhook] Invalid date range')
    if (log) await updateWebhookStatus(log.id, 'FAILED', 'Invalid date range')
    return 'OK'
  }

  const lastEnd = Math.min(end.getTime(), Date.now() + DAY_MS)
  const firstStart = Math.max(Math.min(start.getTime(), lastEnd), lastEnd - MAX_RANGE_MS)
  const bufferStart = new Date(firstStart - DAY_MS)
  const bufferEnd = new Date(lastEnd + DAY_MS)

  try {
    const startDate = bufferStart.toISOString()
    const endDate = bufferEnd.toISOString()
    await dispatchTask(
      'ingest-withings',
      {
        userId: integration.userId,
        startDate,
        endDate,
        fromWebhook: true
      },
      {
        idempotencyKey: `withings-webhook:${integration.userId}:${startDate}:${endDate}`,
        idempotencyKeyTTL: SYNC_DELAY,
        delay: SYNC_DELAY,
        tags: [`user:${integration.userId}`]
      }
    )

    console.log(`[Withings Webhook] Triggered ingestion for user ${integration.userId}`)
    if (log) await updateWebhookStatus(log.id, 'PROCESSED')
  } catch (error: any) {
    console.error('[Withings Webhook] Failed to trigger ingestion:', error)
    if (log)
      await updateWebhookStatus(log.id, 'FAILED', error.message || 'Failed to trigger ingestion')
    // Nothing processes a failed row again, so Withings has to send the event again
    throw createError({ statusCode: 503, statusMessage: 'Event not processed' })
  }

  return 'OK'
})
