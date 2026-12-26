import { createHash } from 'node:crypto'
import type { Integration } from '@prisma/client'
import { prisma } from './db'
import { ensureValidFitbitToken } from './fitbit'

const FITBIT_API_BASE = 'https://api.fitbit.com'
const LEGACY_FITBIT_SUBSCRIPTION_ID = 'coachwatts'
const FITBIT_SUBSCRIPTION_TIMEOUT_MS = 5_000

/** Fitbit collection paths we subscribe to for webhook-driven ingest. */
export const FITBIT_WEBHOOK_COLLECTIONS = ['foods', 'body', 'sleep', 'activities'] as const

export type FitbitWebhookCollection = (typeof FITBIT_WEBHOOK_COLLECTIONS)[number]

export interface FitbitSubscriptionResult {
  subscribed: FitbitWebhookCollection[]
  alreadySubscribed: FitbitWebhookCollection[]
  failed: Array<{ collection: FitbitWebhookCollection; status: number; message: string }>
}

export interface FitbitUnsubscribeResult {
  removed: FitbitWebhookCollection[]
  notFound: FitbitWebhookCollection[]
  failed: Array<{ collection: FitbitWebhookCollection; status: number; message: string }>
}

interface FitbitApiSubscriptionEntry {
  collectionType?: string
  subscriptionId?: string
}

/**
 * Fitbit wants subscription ids to be unique across all athletes, and short. They change with the
 * Fitbit account, because the previous account keeps its own.
 */
export function getFitbitSubscriptionKey(
  integration: Pick<Integration, 'id' | 'externalUserId'>
): string {
  return createHash('sha256')
    .update(`${integration.id}:${integration.externalUserId || ''}`)
    .digest('hex')
    .slice(0, 24)
}

export function getFitbitSubscriptionId(
  subscriptionKey: string,
  collection: FitbitWebhookCollection
): string {
  return `${subscriptionKey}-${collection}`
}

async function listFitbitCollectionSubscriptions(
  accessToken: string,
  collection: FitbitWebhookCollection
): Promise<FitbitApiSubscriptionEntry[] | null> {
  const response = await fetch(`${FITBIT_API_BASE}/1/user/-/${collection}/apiSubscriptions.json`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`
    },
    signal: AbortSignal.timeout(FITBIT_SUBSCRIPTION_TIMEOUT_MS)
  })

  if (!response.ok) return null
  const data = (await response.json().catch(() => null)) as {
    apiSubscriptions?: FitbitApiSubscriptionEntry[]
  } | null
  return Array.isArray(data?.apiSubscriptions) ? data.apiSubscriptions : []
}

async function deleteFitbitCollectionSubscription(
  accessToken: string,
  collection: FitbitWebhookCollection,
  subscriptionId: string
): Promise<Response> {
  return fetch(
    `${FITBIT_API_BASE}/1/user/-/${collection}/apiSubscriptions/${encodeURIComponent(subscriptionId)}.json`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`
      },
      signal: AbortSignal.timeout(FITBIT_SUBSCRIPTION_TIMEOUT_MS)
    }
  )
}

async function subscribeCollection(
  accessToken: string,
  subscriptionKey: string,
  collection: FitbitWebhookCollection
): Promise<{ state: 'subscribed' | 'alreadySubscribed' } | { status: number; message: string }> {
  const subscriptionId = getFitbitSubscriptionId(subscriptionKey, collection)
  const post = () =>
    fetch(
      `${FITBIT_API_BASE}/1/user/-/${collection}/apiSubscriptions/${encodeURIComponent(subscriptionId)}.json`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(FITBIT_SUBSCRIPTION_TIMEOUT_MS)
      }
    )

  let response = await post()
  if (response.status === 409) {
    const existing = (await listFitbitCollectionSubscriptions(accessToken, collection)) || []
    if (existing.some((entry) => entry.subscriptionId === subscriptionId)) {
      return { state: 'alreadySubscribed' }
    }

    // Fitbit keeps one of our subscriptions per athlete and collection. Another id is the old
    // shared one, or left from an earlier connection that could not be removed.
    const outdated = existing.flatMap((entry) => entry.subscriptionId || [])
    if (outdated.length > 0) {
      for (const id of outdated) {
        await deleteFitbitCollectionSubscription(accessToken, collection, id)
      }
      response = await post()
    }
  }

  if (response.ok) return { state: 'subscribed' }
  const errorText = await response.text().catch(() => '')
  return { status: response.status, message: errorText || response.statusText }
}

/**
 * Register Fitbit API subscriptions so the app subscriber endpoint receives POST notifications.
 */
export async function subscribeFitbitWebhooks(
  accessToken: string,
  subscriptionKey: string
): Promise<FitbitSubscriptionResult> {
  const result: FitbitSubscriptionResult = {
    subscribed: [],
    alreadySubscribed: [],
    failed: []
  }

  const outcomes = await Promise.all(
    FITBIT_WEBHOOK_COLLECTIONS.map((collection) =>
      subscribeCollection(accessToken, subscriptionKey, collection).catch((error: any) => ({
        status: 0,
        message: error?.message || 'Network error'
      }))
    )
  )
  outcomes.forEach((outcome, index) => {
    const collection = FITBIT_WEBHOOK_COLLECTIONS[index]!
    if ('state' in outcome) result[outcome.state].push(collection)
    else result.failed.push({ collection, ...outcome })
  })

  return result
}

/**
 * Remove this integration's Fitbit webhook subscriptions.
 */
export async function unsubscribeFitbitWebhooks(
  accessToken: string,
  subscriptionKey: string,
  options: { includeLegacy?: boolean } = {}
): Promise<FitbitUnsubscribeResult> {
  const result: FitbitUnsubscribeResult = {
    removed: [],
    notFound: [],
    failed: []
  }

  const outcomes = await Promise.all(
    FITBIT_WEBHOOK_COLLECTIONS.map(async (collection) => {
      try {
        const [response] = await Promise.all([
          deleteFitbitCollectionSubscription(
            accessToken,
            collection,
            getFitbitSubscriptionId(subscriptionKey, collection)
          ),
          options.includeLegacy
            ? deleteFitbitCollectionSubscription(
                accessToken,
                collection,
                LEGACY_FITBIT_SUBSCRIPTION_ID
              ).catch(() => null)
            : null
        ])
        if (response.ok) return null
        const errorText = await response.text().catch(() => '')
        return { status: response.status, message: errorText || response.statusText }
      } catch (error: any) {
        return { status: 0, message: error?.message || 'Network error' }
      }
    })
  )
  outcomes.forEach((failure, index) => {
    const collection = FITBIT_WEBHOOK_COLLECTIONS[index]!
    if (!failure) result.removed.push(collection)
    else if (failure.status === 404) result.notFound.push(collection)
    else result.failed.push({ collection, ...failure })
  })

  return result
}

/**
 * Ensures per-integration Fitbit webhook subscriptions are registered and recorded in settings.
 * Returns null when already up to date or credentials are unavailable.
 */
export async function ensureFitbitWebhookSubscriptions(
  integration: Integration,
  options: { force?: boolean } = {}
): Promise<FitbitSubscriptionResult | null> {
  if (!integration?.id || !integration?.accessToken) return null

  const key = getFitbitSubscriptionKey(integration)
  const settings = (integration.settings as Record<string, any> | null) || {}
  if (!options.force && settings.webhookSubscriptionsKey === key) {
    return null
  }

  const active = options.force ? integration : await ensureValidFitbitToken(integration)
  const result = await subscribeFitbitWebhooks(active.accessToken, key)

  if (result.failed.every((entry) => entry.status === 403)) {
    // Only this key: the athlete may have changed other settings since the row was read.
    await prisma.$executeRaw`
      UPDATE "Integration"
      SET "settings" =
        CASE WHEN jsonb_typeof("settings") = 'object' THEN "settings" ELSE '{}'::jsonb END ||
        jsonb_build_object('webhookSubscriptionsKey', ${key}::text)
      WHERE "id" = ${integration.id}
    `
  }

  return result
}
