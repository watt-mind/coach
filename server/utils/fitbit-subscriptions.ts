import type { Integration } from '@prisma/client'
import { prisma } from './db'
import { ensureValidFitbitToken } from './fitbit'

const FITBIT_API_BASE = 'https://api.fitbit.com'
const LEGACY_FITBIT_SUBSCRIPTION_ID = 'coachwatts'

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
    }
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
      }
    }
  )
}

/**
 * Register Fitbit API subscriptions so the app subscriber endpoint receives POST notifications.
 * Uses a unique subscription ID per integration and collection, verifies 409 conflicts against
 * this user's own subscriptions, and migrates any legacy shared subscription ID.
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

  for (const collection of FITBIT_WEBHOOK_COLLECTIONS) {
    const subscriptionId = getFitbitSubscriptionId(subscriptionKey, collection)
    const url = `${FITBIT_API_BASE}/1/user/-/${collection}/apiSubscriptions/${encodeURIComponent(subscriptionId)}.json`

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      })

      if (response.ok) {
        result.subscribed.push(collection)
        continue
      }

      if (response.status === 409) {
        const conflictText = await response.text().catch(() => '')
        const existing = await listFitbitCollectionSubscriptions(accessToken, collection)

        if (existing?.some((entry) => entry.subscriptionId === subscriptionId)) {
          result.alreadySubscribed.push(collection)
          continue
        }

        if (existing?.some((entry) => entry.subscriptionId === LEGACY_FITBIT_SUBSCRIPTION_ID)) {
          const removeLegacy = await deleteFitbitCollectionSubscription(
            accessToken,
            collection,
            LEGACY_FITBIT_SUBSCRIPTION_ID
          )
          if (removeLegacy.ok || removeLegacy.status === 404) {
            const retry = await fetch(url, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`
              }
            })
            if (retry.ok) {
              result.subscribed.push(collection)
              continue
            }
            const retryText = await retry.text().catch(() => '')
            result.failed.push({
              collection,
              status: retry.status,
              message: retryText || retry.statusText
            })
            continue
          }
        }

        result.failed.push({
          collection,
          status: 409,
          message: conflictText || response.statusText || 'Conflict'
        })
        continue
      }

      const errorText = await response.text().catch(() => '')
      result.failed.push({
        collection,
        status: response.status,
        message: errorText || response.statusText
      })
    } catch (error: any) {
      result.failed.push({
        collection,
        status: 0,
        message: error?.message || 'Network error'
      })
    }
  }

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

  for (const collection of FITBIT_WEBHOOK_COLLECTIONS) {
    const subscriptionId = getFitbitSubscriptionId(subscriptionKey, collection)

    try {
      const response = await deleteFitbitCollectionSubscription(
        accessToken,
        collection,
        subscriptionId
      )

      if (response.ok) {
        result.removed.push(collection)
      } else if (response.status === 404) {
        result.notFound.push(collection)
      } else {
        const errorText = await response.text().catch(() => '')
        result.failed.push({
          collection,
          status: response.status,
          message: errorText || response.statusText
        })
      }

      if (options.includeLegacy) {
        await deleteFitbitCollectionSubscription(
          accessToken,
          collection,
          LEGACY_FITBIT_SUBSCRIPTION_ID
        ).catch(() => {})
      }
    } catch (error: any) {
      result.failed.push({
        collection,
        status: 0,
        message: error?.message || 'Network error'
      })
    }
  }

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

  const settings = (integration.settings as Record<string, any> | null) || {}
  if (!options.force && settings.webhookSubscriptionsKey === integration.id) {
    return null
  }

  const active = options.force ? integration : await ensureValidFitbitToken(integration)
  const result = await subscribeFitbitWebhooks(active.accessToken, integration.id)

  if (result.failed.every((entry) => entry.status === 403)) {
    await prisma.integration.update({
      where: { id: integration.id },
      data: {
        settings: {
          ...settings,
          webhookSubscriptionsKey: integration.id
        }
      }
    })
  }

  return result
}
