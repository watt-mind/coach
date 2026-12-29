import { createError } from 'h3'
import type {
  SubscriptionEnvironment,
  SubscriptionProvider,
  SubscriptionTier
} from '@prisma/client'
import { ofetch } from 'ofetch'
import { isProviderSubscriptionEntitled } from '../../shared/provider-subscriptions'
import { prisma } from './db'
import { auditLogRepository } from './repositories/auditLogRepository'
import {
  ensureLegacyStripeSubscription,
  findRecordedTier,
  normalizeRevenueCatStatus,
  pickStripeSubscriptionId,
  providerFromRevenueCatStore,
  providerSubscriptionExternalId,
  recordRevenueCatSubscription,
  resolveProviderProductTier,
  revenueCatAccessEnd,
  upsertProviderSubscription
} from './provider-subscriptions'
import { preservePaidPlanWithoutStripeData } from './old-stripe-plan'

type RevenueCatSubscription = {
  expires_date?: string | null
  product_plan_identifier?: string | null
  grace_period_expires_date?: string | null
  store?: string
  store_transaction_id?: string | null
  unsubscribe_detected_at?: string | null
  billing_issues_detected_at?: string | null
  refunded_at?: string | null
  is_sandbox?: boolean
}

type RevenueCatSubscriberResponse = {
  request_date?: string
  subscriber: {
    management_url?: string | null
    entitlements?: Record<string, { product_identifier?: string }>
    subscriptions?: Record<string, RevenueCatSubscription>
  }
}

export type RevenueCatConfig = Partial<
  Pick<
    ReturnType<typeof useRuntimeConfig>,
    | 'revenueCatApiBaseUrl'
    | 'revenueCatSecretApiKey'
    | 'revenueCatAcceptSandbox'
    | 'subscriptionSupporterProductIds'
    | 'subscriptionProProductIds'
  >
>

type RevenueCatRequestOptions = {
  method?: 'POST'
  headers: Record<string, string>
  body?: Record<string, string>
}

/** `ofetch` repeats a failed GET once, so a webhook waits at most twice as long. */
const REVENUECAT_TIMEOUT_MS = 12_000

/** RevenueCat's own flag decides; the test transaction prefix only counts when it is missing. */
function isSandboxSubscription(item: RevenueCatSubscription) {
  return item.is_sandbox ?? item.store_transaction_id?.startsWith('test') ?? false
}

// Lazy $fetch access (top-level $fetch breaks Nitro prerender) + cast to bypass
// Nitro internal-route inference for dynamic external RevenueCat URLs. Workers have no $fetch.
function revenueCatFetch<T = unknown>(url: string, options: RevenueCatRequestOptions): Promise<T> {
  return ((globalThis.$fetch ?? ofetch) as any)(url, { ...options, timeout: REVENUECAT_TIMEOUT_MS })
}

function requiredRevenueCatKey(config: RevenueCatConfig): string {
  const key = config.revenueCatSecretApiKey
  if (!key)
    throw createError({ statusCode: 503, message: 'RevenueCat reconciliation is not configured' })
  return key
}

export async function fetchRevenueCatSubscriber(
  userId: string,
  config: RevenueCatConfig = useRuntimeConfig()
) {
  return await revenueCatFetch<RevenueCatSubscriberResponse>(
    `${config.revenueCatApiBaseUrl || 'https://api.revenuecat.com/v1'}/subscribers/${encodeURIComponent(userId)}`,
    {
      headers: {
        Authorization: `Bearer ${requiredRevenueCatKey(config)}`,
        Accept: 'application/json'
      }
    }
  )
}

/** Whether a store plan of the user, or the given one, has not ended in our data. */
export async function hasRunningStorePlan(
  userId: string,
  plan?: { provider: SubscriptionProvider; externalId: string }
) {
  const rows = await prisma.providerSubscription.findMany({
    where: { userId, provider: { in: ['APPLE', 'GOOGLE'] } }
  })
  return rows.some(
    (row) =>
      (row.status === 'ACTIVE' || isProviderSubscriptionEntitled(row)) &&
      (!plan ||
        (row.provider === plan.provider &&
          // An older Google row has its base plan in the id.
          (row.externalId === plan.externalId || row.externalId.startsWith(`${plan.externalId}:`))))
  )
}

/** Status and end of access that an item of RevenueCat's subscriber data stands for. */
function readAccess(item: RevenueCatSubscription) {
  const expiration = item.expires_date ? new Date(item.expires_date) : null
  const gracePeriodEnd = item.grace_period_expires_date
    ? new Date(item.grace_period_expires_date)
    : null
  const entitlementEnd = revenueCatAccessEnd(expiration, gracePeriodEnd)
  const expired = Boolean(expiration && entitlementEnd && entitlementEnd <= new Date())
  return {
    entitlementEnd,
    status: expired
      ? ('EXPIRED' as const)
      : normalizeRevenueCatStatus({
          expirationAt: expiration,
          gracePeriodEnd,
          billingIssue: Boolean(item.billing_issues_detected_at),
          unsubscribeDetected: Boolean(item.unsubscribe_detected_at),
          refunded: Boolean(item.refunded_at)
        }),
    rawStatus: expired ? 'EXPIRED' : 'REVENUECAT_RECONCILE'
  }
}

type RevenueCatAccess = ReturnType<typeof readAccess>

function isBetterAccess(a: RevenueCatAccess, b: RevenueCatAccess) {
  const entitled = Number(isProviderSubscriptionEntitled(a))
  const otherEntitled = Number(isProviderSubscriptionEntitled(b))
  const end = (access: RevenueCatAccess) => access.entitlementEnd?.getTime() ?? Infinity
  return entitled === otherEntitled ? end(a) > end(b) : entitled > otherEntitled
}

/**
 * Store what RevenueCat shows for a user. It creates a customer it does not know, so an empty
 * answer can also mean the key of another project; `hasListed` says that it was not empty. With
 * `keepMissing`, a store plan we hold that the answer does not list stays, and the ids of such plans
 * are returned. Then only an answer with another paid store plan is stored, and the first refund of
 * a plan we hold, which the right project alone can know.
 */
export async function reconcileRevenueCatSubscriber(
  userId: string,
  config: RevenueCatConfig = useRuntimeConfig(),
  { keepMissing = false } = {}
): Promise<{ missingIds: string[]; hasListed: boolean }> {
  const acceptSandbox = config.revenueCatAcceptSandbox === 'true'
  const response = await fetchRevenueCatSubscriber(userId, config)
  const eventAt = response.request_date ? new Date(response.request_date) : new Date()
  const hasListed = Object.keys(response.subscriber.subscriptions ?? {}).length > 0
  const seen: string[] = []
  const mappingFailures: string[] = []
  const entitlementByProduct = new Map<string, string[]>()
  for (const [entitlementId, entitlement] of Object.entries(
    response.subscriber.entitlements ?? {}
  )) {
    if (!entitlement.product_identifier) continue
    const current = entitlementByProduct.get(entitlement.product_identifier) ?? []
    current.push(entitlementId)
    entitlementByProduct.set(entitlement.product_identifier, current)
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { stripeSubscriptionId: true }
  })
  // Store rows recompute the plan below, which would drop a Stripe plan that has no row yet.
  await ensureLegacyStripeSubscription(userId)
  await preservePaidPlanWithoutStripeData(userId)
  const listed: {
    productId: string
    planId: string
    externalId: string
    provider: SubscriptionProvider
    item: RevenueCatSubscription
    isSandbox: boolean
    access: RevenueCatAccess
  }[] = []
  for (const [productId, item] of Object.entries(response.subscriber.subscriptions ?? {})) {
    const provider = providerFromRevenueCatStore(item.store ?? '')
    if (!provider) continue
    const planId =
      provider === 'GOOGLE' && item.product_plan_identifier && !productId.includes(':')
        ? `${productId}:${item.product_plan_identifier}`
        : productId
    const externalId = providerSubscriptionExternalId({
      userId,
      provider,
      productId,
      storeTransactionId: item.store_transaction_id,
      stripeSubscriptionId: user?.stripeSubscriptionId
    })
    // Always mark RC-present rows as seen, so that mapping failures and skipped sandbox
    // purchases cannot expire active subs.
    seen.push(externalId)
    const isSandbox = isSandboxSubscription(item)
    if (isSandbox && !acceptSandbox) continue
    const entry = {
      productId,
      planId,
      externalId,
      provider,
      item,
      isSandbox,
      access: readAccess(item)
    }
    // The base plans of a Google product share one row, which shows the one that gives access.
    const sameRow =
      provider === 'GOOGLE' ? listed.findIndex((other) => other.externalId === externalId) : -1
    if (sameRow < 0) listed.push(entry)
    else if (isBetterAccess(entry.access, listed[sameRow]!.access)) listed[sameRow] = entry
  }
  const mapped: ((typeof listed)[number] & { tier: SubscriptionTier })[] = []
  for (const entry of listed) {
    const { productId, planId, externalId, provider, item } = entry
    try {
      const tier = resolveProviderProductTier(planId, entitlementByProduct.get(productId), config)
      mapped.push({ ...entry, tier })
    } catch {
      mappingFailures.push(productId)
      // Only a refund of a plan we already recorded can be applied without the mapping.
      const tier = item.refunded_at
        ? await findRecordedTier(
            userId,
            provider,
            provider === 'STRIPE' ? pickStripeSubscriptionId(item.store_transaction_id) : externalId
          )
        : null
      if (tier) mapped.push({ ...entry, tier })
    }
  }
  const unseen = await prisma.providerSubscription.findMany({
    where: { userId, provider: { in: ['APPLE', 'GOOGLE'] }, externalId: { notIn: seen } }
  })
  const missing = unseen.filter(
    // An older Google row has its base plan in the id.
    (row) => !seen.some((id) => row.externalId.startsWith(`${id}:`))
  )
  const missingIds = missing
    .filter((row) => row.status === 'ACTIVE' || isProviderSubscriptionEntitled(row))
    .map((row) => row.externalId)
  let toStore = mapped
  if (keepMissing && missingIds.length > 0) {
    console.error(
      `RevenueCat does not list the store plan of user ${userId}, so it was kept. If this happens for many users, check that the key belongs to the right project`
    )
    // Storing anything recomputes the plan, which would drop a kept one that is past its end.
    const isPaid = mapped.some(
      ({ provider, access }) => provider !== 'STRIPE' && isProviderSubscriptionEntitled(access)
    )
    if (!isPaid) {
      toStore = []
      for (const entry of mapped) {
        if (!entry.item.refunded_at || entry.provider === 'STRIPE') continue
        if (await hasRunningStorePlan(userId, entry)) toStore.push(entry)
      }
    }
  }
  for (const { planId, externalId, provider, item, isSandbox, access, tier } of toStore) {
    await recordRevenueCatSubscription(
      {
        userId,
        provider,
        externalId,
        productId: planId,
        tier,
        ...access,
        autoRenew: !item.unsubscribe_detected_at,
        environment: (isSandbox ? 'SANDBOX' : 'PRODUCTION') as SubscriptionEnvironment,
        managementUrl: response.subscriber.management_url,
        lastEventAt: eventAt,
        metadata: { storeTransactionId: item.store_transaction_id ?? null }
      },
      pickStripeSubscriptionId(item.store_transaction_id)
    )
  }
  for (const item of keepMissing ? [] : missing) {
    await upsertProviderSubscription({
      userId,
      provider: item.provider,
      externalId: item.externalId,
      productId: item.productId,
      tier: item.tier,
      status: 'EXPIRED',
      rawStatus: 'ABSENT_FROM_REVENUECAT',
      entitlementEnd: item.entitlementEnd,
      environment: item.environment,
      managementUrl: response.subscriber.management_url,
      lastEventAt: eventAt
    })
  }
  if (mappingFailures.length > 0) {
    await auditLogRepository.log({
      userId,
      action: 'REVENUECAT_PRODUCT_MAPPING_FAILED',
      resourceType: 'SUBSCRIPTION',
      metadata: { productIds: mappingFailures, source: 'reconcile' }
    })
  }
  return { missingIds: keepMissing ? missingIds : [], hasListed }
}

export async function trackStripeInRevenueCat(userId: string, subscriptionId: string) {
  const config = useRuntimeConfig()
  if (!config.revenueCatStripePublicApiKey) return
  try {
    await revenueCatFetch(
      `${config.revenueCatApiBaseUrl || 'https://api.revenuecat.com/v1'}/receipts`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.revenueCatStripePublicApiKey}`,
          'X-Platform': 'stripe'
        },
        body: { app_user_id: userId, fetch_token: subscriptionId }
      }
    )
  } catch (error) {
    console.error('RevenueCat Stripe tracking failed; Stripe remains canonical until retry', error)
  }
}
