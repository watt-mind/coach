import { prisma } from './db'
import { isMobilePushTypeEnabled } from './mobile-push-preferences'

export type ExpoPushEventType =
  'RECOMMENDATION_READY' | 'WORKOUT_ANALYSIS_READY' | 'SYNC_COMPLETED' | 'COACH_MESSAGE'

export type ExpoPushPayload = {
  title: string
  body: string
  type: ExpoPushEventType
  path?: string
  notificationId?: string
  /** Leaves out devices with an older app, which cannot show what the push is about. */
  minAppVersion?: string
  extra?: Record<string, string | number | boolean | null>
}

type ExpoPushTicket = {
  status: 'ok' | 'error'
  id?: string
  message?: string
  details?: { error?: string }
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
// Expo rejects a whole request that carries more messages than this.
const EXPO_PUSH_BATCH_SIZE = 100

function buildExpoPushHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json'
  }

  const accessToken = process.env.EXPO_ACCESS_TOKEN?.trim()
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`
  }

  return headers
}

const isAtLeast = (version: string | null, minimum: string) =>
  Boolean(version && version.localeCompare(minimum, 'en', { numeric: true }) >= 0)

function tokenSuffix(token: string | undefined): string | undefined {
  if (!token || token.length < 8) return undefined
  return token.slice(-8)
}

/**
 * Send an Expo push to all registered devices for a user.
 * Honors server push preferences (issue 365). Best-effort: never throws to
 * callers; logs skips / failures and prunes DeviceNotRegistered tokens.
 *
 * Optional `EXPO_ACCESS_TOKEN` is sent as `Authorization: Bearer …` when set.
 * Receipt polling is intentionally deferred — see docs/04-guides/expo-push.md.
 */
export async function sendExpoPushToUser(userId: string, payload: ExpoPushPayload): Promise<void> {
  try {
    const enabled = await isMobilePushTypeEnabled(userId, payload.type)
    if (!enabled) {
      console.info(`Expo push skipped for user ${userId}: preference disabled`, {
        type: payload.type,
        reason: 'preference_disabled'
      })
      return
    }

    const { minAppVersion } = payload
    const registered = await prisma.mobilePushDevice.findMany({
      where: { userId },
      select: { id: true, token: true, appVersion: true }
    })
    const devices = minAppVersion
      ? registered.filter(({ appVersion }) => isAtLeast(appVersion, minAppVersion))
      : registered

    if (devices.length === 0) {
      return
    }

    const messages = devices.map((device) => ({
      to: device.token,
      sound: 'default' as const,
      title: payload.title,
      body: payload.body,
      data: {
        type: payload.type,
        ...(payload.path ? { path: payload.path } : {}),
        ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
        ...(payload.extra ?? {})
      }
    }))

    const staleTokens: string[] = []
    let okCount = 0
    let ticketErrorCount = 0
    let receiptIdCount = 0
    let failedBatches = 0

    for (let start = 0; start < messages.length; start += EXPO_PUSH_BATCH_SIZE) {
      const batchDevices = devices.slice(start, start + EXPO_PUSH_BATCH_SIZE)
      const failureContext = {
        userId,
        type: payload.type,
        notificationId: payload.notificationId,
        deviceCount: batchDevices.length
      }
      let tickets: ExpoPushTicket[]

      try {
        const response = await fetch(EXPO_PUSH_URL, {
          method: 'POST',
          headers: buildExpoPushHeaders(),
          body: JSON.stringify(messages.slice(start, start + EXPO_PUSH_BATCH_SIZE))
        })

        if (!response.ok) {
          failedBatches++
          console.warn(`Expo push send failed for user ${userId}: HTTP ${response.status}`, {
            ...failureContext,
            httpStatus: response.status,
            reason: 'http_error'
          })
          continue
        }

        const json = (await response.json()) as { data?: ExpoPushTicket[] }
        tickets = json.data ?? []
      } catch (error) {
        failedBatches++
        console.warn(`Expo push send failed for user ${userId}:`, error, {
          ...failureContext,
          reason: 'network_error'
        })
        continue
      }

      for (let i = 0; i < tickets.length; i++) {
        const ticket = tickets[i]
        const device = batchDevices[i]
        if (!ticket) continue

        if (ticket.status === 'ok') {
          okCount++
          if (ticket.id) receiptIdCount++
          continue
        }

        ticketErrorCount++
        const errorCode = ticket.details?.error

        if (errorCode === 'DeviceNotRegistered') {
          const token = device?.token
          if (token) staleTokens.push(token)
          continue
        }

        // MessageTooBig, MessageRateExceeded, InvalidCredentials, etc.
        console.warn('Expo push ticket error', {
          userId,
          type: payload.type,
          notificationId: payload.notificationId,
          deviceId: device?.id,
          tokenSuffix: tokenSuffix(device?.token),
          ticketIndex: start + i,
          error: errorCode ?? 'unknown',
          message: ticket.message?.replace(/Expo(nent)?PushToken\[[^\]]*\]/g, '[token]'),
          reason: 'ticket_error'
        })
      }
    }

    if (staleTokens.length > 0) {
      await prisma.mobilePushDevice.deleteMany({
        where: { token: { in: staleTokens } }
      })
    }

    console.info('Expo push send completed', {
      userId,
      type: payload.type,
      notificationId: payload.notificationId,
      deviceCount: devices.length,
      ok: okCount,
      ticketErrors: ticketErrorCount,
      pruned: staleTokens.length,
      receiptIdCount,
      failedBatches,
      reason: 'send_completed'
    })
  } catch (error) {
    console.warn(`Expo push send failed for user ${userId}:`, error)
  }
}
