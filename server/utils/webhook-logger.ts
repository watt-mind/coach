import { prisma } from './db'

/** What the event type of an app's webhook log rows ends with. App names are not unique. */
export const oauthWebhookAppSuffix = (appId: string) => `:${appId}`

/** The worker reads the app name from the second part, so the id comes last. */
export const oauthWebhookEventType = (app: { id: string; name: string }) =>
  `oauth:${app.name}${oauthWebhookAppSuffix(app.id)}`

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
    return await prisma.webhookLog.create({
      data: {
        provider: data.provider,
        eventType: data.eventType,
        payload: data.payload,
        headers: data.headers,
        query: data.query,
        status: data.status || 'PENDING',
        error: data.error,
        secretStatus: data.secretStatus
      }
    })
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
      data: finishedFields(status, detail)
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
