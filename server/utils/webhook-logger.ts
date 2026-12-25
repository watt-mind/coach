import { prisma } from './db'
import { publishRealtimeSignal } from './realtime-bus'

export const WEBHOOK_PENDING_SIGNAL = 'webhook_pending'

/** What the event type of an app's webhook log rows ends with. App names are not unique. */
export const oauthWebhookAppSuffix = (appId: string) => `:${appId}`

/** The worker reads the app name from the second part, so the id comes last. */
export const oauthWebhookEventType = (app: { id: string; name: string }) =>
  `oauth:${app.name}${oauthWebhookAppSuffix(app.id)}`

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

/** The headers and query of a request to an app's webhook, without values that may be secret. */
export function redactWebhookRequest(request: { headers: unknown; query: unknown }) {
  return {
    headers: redactValues(request.headers, VISIBLE_HEADERS),
    // Apps choose their own query parameters, and the webhook secret can be one of them.
    query: redactValues(request.query)
  }
}

export async function logWebhookRequest(data: {
  provider: string
  eventType?: string
  payload?: any
  headers?: any
  query?: any
  status?: string
  error?: string
  secretStatus?: string
}) {
  try {
    const status = data.status || 'PENDING'
    const created = await prisma.webhookLog.create({
      data: {
        provider: data.provider,
        eventType: data.eventType,
        payload: data.payload,
        headers: data.headers,
        query: data.query,
        status,
        error: data.error,
        secretStatus: data.secretStatus
      },
      select: { id: true }
    })
    if (status === 'PENDING' && data.provider !== 'resend') {
      void publishRealtimeSignal(WEBHOOK_PENDING_SIGNAL)
    }
    return created
  } catch (err) {
    // Fail silently so we don't break the webhook response if logging fails
    console.error('Failed to log webhook:', err)
    return null
  }
}

function finishedFields(status: string, detail?: string) {
  return {
    status,
    ...(status === 'FAILED'
      ? { error: detail, message: null }
      : // Also clears the error of an earlier attempt that a retry has since recovered from.
        { error: null, message: detail ?? null }),
    processedAt: new Date()
  }
}

/** `detail` is stored in `error` for a FAILED row and in `message` for any other status. */
export async function updateWebhookStatus(id: string, status: string, detail?: string) {
  if (!id) return

  try {
    await prisma.webhookLog.update({
      where: { id },
      data: finishedFields(status, detail),
      select: { id: true }
    })
  } catch (err) {
    console.error('Failed to update webhook log:', err)
  }
}

/** Like `updateWebhookStatus`, but leaves a row alone that is no longer QUEUED. */
export async function finishQueuedWebhook(id: string, status: string, detail?: string) {
  try {
    await prisma.webhookLog.updateMany({
      where: { id, status: 'QUEUED' },
      data: finishedFields(status, detail)
    })
  } catch (err) {
    console.error('Failed to update webhook log:', err)
  }
}
