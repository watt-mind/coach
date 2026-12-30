import { createError } from 'h3'
import type {
  Prisma,
  ProviderSubscription,
  ProviderSubscriptionStatus,
  SubscriptionEnvironment,
  SubscriptionProvider,
  SubscriptionTier
} from '@prisma/client'
import {
  baseProductId,
  isProviderSubscriptionEntitled,
  pickStripeSubscriptionId,
  projectProviderSubscriptions,
  providerSubscriptionExternalId
} from '../../shared/provider-subscriptions'
import { prisma } from './db'
import { auditLogRepository } from './repositories/auditLogRepository'
import { getUserEntitlements } from './entitlements'
import { getActivePromotionalGrant } from './partner-campaigns'
import { LIVE_STRIPE_PRODUCT_IDS, parseIdList } from './subscription-tier'

export { pickStripeSubscriptionId, providerSubscriptionExternalId }

/** `rawStatus` of a Stripe row whose current payment was refunded in full. */
export const STRIPE_REFUNDED_STATUS = 'STRIPE_PAYMENT_REFUNDED'

/** `rawStatus` of a Stripe row that is kept without data, see `old-stripe-plan.ts`. */
export const OLD_STRIPE_ACCOUNT_STATUS = 'OLD_STRIPE_ACCOUNT_KEPT'

export function isKeptOldStripeRow(
  row: Pick<ProviderSubscription, 'provider' | 'status' | 'rawStatus'>
) {
  return (
    row.provider === 'STRIPE' &&
    row.status === 'ACTIVE' &&
    row.rawStatus === OLD_STRIPE_ACCOUNT_STATUS
  )
}

/**
 * Whether a plan stored without its source is one from an app store. A store plan that has ended
 * says nothing about another plan of its tier, unless the end date shows they are the same.
 */
export function isStorePlan(
  rows: Pick<ProviderSubscription, 'provider' | 'tier' | 'status' | 'entitlementEnd'>[],
  tier: ProviderSubscription['tier'],
  end: Date | null
) {
  return rows.some(
    (row) =>
      row.provider !== 'STRIPE' &&
      row.tier === tier &&
      (!['EXPIRED', 'REVOKED'].includes(row.status) ||
        (end !== null && row.entitlementEnd?.getTime() === end.getTime()))
  )
}

export function findKeptOldStripeRow(userId: string) {
  return prisma.providerSubscription.findFirst({
    where: { userId, provider: 'STRIPE', status: 'ACTIVE', rawStatus: OLD_STRIPE_ACCOUNT_STATUS }
  })
}

export const PRODUCT_MAPPING_DOC = 'docs/06-plans/subscription-operations.md'

export function resolveProviderProductTier(
  productId: string,
  entitlementIds: string[] = [],
  config: {
    subscriptionSupporterProductIds?: string
    subscriptionProProductIds?: string
  } = useRuntimeConfig()
): SubscriptionTier {
  if (entitlementIds.includes('pro')) return 'PRO'
  if (entitlementIds.includes('supporter')) return 'SUPPORTER'
  const supporter = parseIdList(config.subscriptionSupporterProductIds)
  const pro = parseIdList(config.subscriptionProProductIds)
  if (pro.includes(productId)) return 'PRO'
  if (supporter.includes(productId)) return 'SUPPORTER'
  // The setting and RevenueCat can name a Google product with or without its base plan.
  const isSameProduct = (id: string) => baseProductId(id) === baseProductId(productId)
  const isPro = pro.some(isSameProduct)
  if (isPro !== supporter.some(isSameProduct)) return isPro ? 'PRO' : 'SUPPORTER'
  if (LIVE_STRIPE_PRODUCT_IDS.PRO.includes(productId)) return 'PRO'
  if (LIVE_STRIPE_PRODUCT_IDS.SUPPORTER.includes(productId)) return 'SUPPORTER'
  throw createError({
    statusCode: 422,
    message: `Unknown subscription product '${productId}'; update ${PRODUCT_MAPPING_DOC}`
  })
}

export function providerFromRevenueCatStore(store: string): SubscriptionProvider | null {
  if (store === 'APP_STORE' || store === 'app_store' || store === 'MAC_APP_STORE') return 'APPLE'
  if (store === 'PLAY_STORE' || store === 'play_store') return 'GOOGLE'
  if (store === 'STRIPE' || store === 'stripe') return 'STRIPE'
  return null
}

export function normalizeRevenueCatStatus(input: {
  type?: string
  expirationAt?: Date | null
  gracePeriodEnd?: Date | null
  billingIssue?: boolean
  unsubscribeDetected?: boolean
  refunded?: boolean
}): ProviderSubscriptionStatus {
  if (input.refunded || input.type === 'REFUND' || input.type === 'REFUNDED') return 'REVOKED'
  if (input.type === 'EXPIRATION') return 'EXPIRED'
  if (input.type === 'SUBSCRIPTION_PAUSED') return 'PAUSED'
  if (input.billingIssue) {
    return input.gracePeriodEnd && input.gracePeriodEnd > new Date()
      ? 'GRACE_PERIOD'
      : 'BILLING_RETRY'
  }
  if (input.unsubscribeDetected || input.type === 'CANCELLATION') return 'CANCELED'
  return 'ACTIVE'
}

/** Stores keep access on during the grace period of a failed renewal. */
export function revenueCatAccessEnd(expiration: Date | null, gracePeriodEnd: Date | null) {
  return gracePeriodEnd && gracePeriodEnd > (expiration ?? new Date(0))
    ? gracePeriodEnd
    : expiration
}

function legacyStatus(status: ProviderSubscriptionStatus) {
  if (status === 'ACTIVE') return 'ACTIVE' as const
  if (status === 'CANCELED') return 'CANCELED' as const
  if (status === 'GRACE_PERIOD' || status === 'BILLING_RETRY' || status === 'PAST_DUE') {
    return 'PAST_DUE' as const
  }
  return 'NONE' as const
}

/** The `User.subscription*` fields that a provider projection resolves to. */
export function canonicalSubscriptionFields(
  projection: ReturnType<typeof projectProviderSubscriptions>
) {
  const ranks = { FREE: 0, SUPPORTER: 1, PRO: 2 }
  // Only an active plan is valid without an end date, and it is open-ended.
  const endTime = (item: { entitlementEnd: Date | null }) =>
    item.entitlementEnd?.getTime() ?? Number.MAX_SAFE_INTEGER
  const primary = [...projection.valid].sort(
    (a, b) =>
      ranks[b.tier] - ranks[a.tier] || endTime(b) - endTime(a) || a.status.localeCompare(b.status)
  )[0]
  return {
    subscriptionTier: projection.tier,
    subscriptionStatus: primary ? legacyStatus(primary.status) : ('NONE' as const),
    subscriptionPeriodEnd: primary?.entitlementEnd ?? null
  }
}

/**
 * Run provider row changes and the recompute of one user at a time. The lock does not block
 * inserts of rows that reference the user, so audit entries can be written from elsewhere.
 * No network calls inside.
 */
export function withUserLock<T>(userId: string, run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      return run(tx)
    },
    { maxWait: 5_000, timeout: 10_000 }
  )
}

/** Requires the user lock. */
export async function writeCanonicalSubscription(tx: Prisma.TransactionClient, userId: string) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { subscriptionStatus: true }
  })
  const subscriptions = await tx.providerSubscription.findMany({ where: { userId } })
  const projection = projectProviderSubscriptions(subscriptions)
  if (user.subscriptionStatus !== 'CONTRIBUTOR') {
    await tx.user.update({
      where: { id: userId },
      data: canonicalSubscriptionFields(projection)
    })
  }
  return projection
}

/**
 * After the Stripe subscription `endedId` ended: keep the user's id when it names another one that
 * is not known to be over, otherwise point it at one that still pays, or clear it.
 */
export async function releaseStripeSubscriptionId(userId: string, endedId: string) {
  await withUserLock(userId, async (tx) => {
    const { stripeSubscriptionId: currentId } = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { stripeSubscriptionId: true }
    })
    const others = await tx.providerSubscription.findMany({
      where: { userId, provider: 'STRIPE', externalId: { not: endedId, startsWith: 'sub_' } },
      orderBy: { createdAt: 'desc' }
    })
    if (currentId && currentId !== endedId) {
      const current = others.find((row) => row.externalId === currentId)
      const isOver =
        current &&
        ['EXPIRED', 'REVOKED'].includes(current.status) &&
        // Refunded, but still renewing in Stripe.
        current.rawStatus !== STRIPE_REFUNDED_STATUS
      if (!isOver) return
    }
    const paid = others.find((row) => isProviderSubscriptionEntitled(row))
    await tx.user.update({
      where: { id: userId },
      data: { stripeSubscriptionId: paid?.externalId ?? null }
    })
  })
}

async function logProviderCollision(
  userId: string,
  projection: ReturnType<typeof projectProviderSubscriptions>
) {
  if (!projection.hasCollision) return
  await auditLogRepository.log({
    userId,
    action: 'SUBSCRIPTION_PROVIDER_COLLISION',
    resourceType: 'SUBSCRIPTION',
    metadata: { providers: projection.valid.map((item) => item.provider), tier: projection.tier }
  })
}

export async function recomputeCanonicalSubscription(userId: string) {
  const projection = await withUserLock(userId, (tx) => writeCanonicalSubscription(tx, userId))
  await logProviderCollision(userId, projection)
  return projection
}

async function resolveStripeExternalId(
  tx: Prisma.TransactionClient,
  userId: string,
  externalId: string
): Promise<string> {
  const preferred = pickStripeSubscriptionId(externalId)
  if (preferred) return preferred
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { stripeSubscriptionId: true }
  })
  return pickStripeSubscriptionId(user?.stripeSubscriptionId) ?? externalId
}

/**
 * Collapse RevenueCat composite STRIPE rows onto the canonical Stripe subscription id row.
 * Other `sub_` rows are real subscriptions, which only their own Stripe state may close.
 */
export async function expireSupersededStripeProviderRows(
  userId: string,
  keepExternalId: string,
  client: Prisma.TransactionClient = prisma
) {
  const result = await client.providerSubscription.updateMany({
    where: {
      userId,
      provider: 'STRIPE',
      externalId: { not: keepExternalId },
      NOT: { externalId: { startsWith: 'sub_' } },
      status: { notIn: ['EXPIRED', 'REVOKED'] }
    },
    data: {
      status: 'EXPIRED',
      rawStatus: 'SUPERSEDED_DUPLICATE_STRIPE_ROW',
      autoRenew: false
    }
  })
  return result.count
}

/** Google rows from before the base plan was left out of `externalId`. */
function findGoogleCopies(tx: Prisma.TransactionClient, input: ProviderSubscriptionInput) {
  if (input.provider !== 'GOOGLE') return []
  return tx.providerSubscription.findMany({
    where: {
      userId: input.userId,
      provider: 'GOOGLE',
      externalId: { startsWith: `${input.externalId}:` }
    }
  })
}

/**
 * After a change of the Google base plan, the end of the old one is still reported. Only events
 * (`lastEventId`) can be about the old plan, a reconcile reads the current one.
 */
function isAboutReplacedGooglePlan(input: ProviderSubscriptionInput, rows: ProviderSubscription[]) {
  if (input.provider !== 'GOOGLE' || !input.lastEventId || input.status === 'ACTIVE') return false
  if (!input.productId.includes(':')) return false
  const entitled = rows.filter((row) => isProviderSubscriptionEntitled(row))
  return (
    entitled.some((row) => row.productId.includes(':')) &&
    entitled.every((row) => row.productId !== input.productId)
  )
}

/**
 * The end or cancellation of a replaced Google base plan can arrive before the older purchase or
 * renewal of the new one. A late renewal of the replaced plan looks the same, so only RevenueCat
 * knows which of the two is current.
 */
function isUnclearGooglePlanChange(
  input: ProviderSubscriptionInput,
  newer: ProviderSubscription[]
) {
  if (input.provider !== 'GOOGLE' || !input.lastEventId || input.status !== 'ACTIVE') return false
  if (!input.productId.includes(':')) return false
  const { status, entitlementEnd = null } = input
  return (
    isProviderSubscriptionEntitled({ status, entitlementEnd }) &&
    newer.every(
      (row) =>
        ['EXPIRED', 'CANCELED', 'GRACE_PERIOD', 'BILLING_RETRY'].includes(row.status) &&
        row.productId.includes(':') &&
        row.productId !== input.productId
    )
  )
}

type ProviderSubscriptionInput = {
  userId: string
  provider: SubscriptionProvider
  externalId: string
  productId: string
  tier: SubscriptionTier
  status: ProviderSubscriptionStatus
  rawStatus?: string | null
  entitlementEnd?: Date | null
  autoRenew?: boolean | null
  environment?: SubscriptionEnvironment
  managementUrl?: string | null
  lastEventId?: string | null
  lastEventAt?: Date | null
  metadata?: Prisma.InputJsonValue
}

/**
 * `supersede: false` leaves RevenueCat copies of the user's Stripe plan alone. A refunded Stripe
 * row stays revoked unless `paymentSettled` says that Stripe shows a payment for it again.
 * `rejectTie: true` stores nothing and returns `tied` when the row holds something else from the
 * same moment, so that the caller can read which of the two is current.
 * `unclear` marks a stale event that may still name the current plan: the caller reconciles.
 */
export async function upsertProviderSubscription(
  input: ProviderSubscriptionInput,
  { supersede = true, paymentSettled = false, rejectTie = false } = {}
): Promise<{
  subscription: ProviderSubscription
  stale: boolean
  tied?: boolean
  unclear?: boolean
}> {
  const { projection, ...result } = await withUserLock(input.userId, async (tx) => {
    const externalId =
      input.provider === 'STRIPE'
        ? await resolveStripeExternalId(tx, input.userId, input.externalId)
        : input.externalId
    const existing = await tx.providerSubscription.findUnique({
      where: { provider_externalId: { provider: input.provider, externalId } }
    })
    const isRefundHeld =
      input.provider === 'STRIPE' &&
      existing?.rawStatus === STRIPE_REFUNDED_STATUS &&
      !paymentSettled &&
      input.status !== 'EXPIRED'
    const payload: ProviderSubscriptionInput = {
      ...input,
      externalId,
      ...(isRefundHeld ? { status: 'REVOKED', rawStatus: STRIPE_REFUNDED_STATUS } : {})
    }
    const copies = await findGoogleCopies(tx, payload)
    const stored = existing ? [existing, ...copies] : copies
    const newer = stored.filter(
      (row) => row.lastEventAt && payload.lastEventAt && row.lastEventAt > payload.lastEventAt
    )
    if (newer.length > 0) {
      const unclear = isUnclearGooglePlanChange(payload, newer)
      return { subscription: newer[0]!, stale: true, unclear, projection: null }
    }
    if (isAboutReplacedGooglePlan(payload, stored)) {
      return { subscription: stored[0]!, stale: true, projection: null }
    }
    if (
      rejectTie &&
      existing?.lastEventAt &&
      existing.lastEventAt.getTime() === payload.lastEventAt?.getTime() &&
      (existing.status !== payload.status ||
        existing.tier !== payload.tier ||
        existing.entitlementEnd?.getTime() !== payload.entitlementEnd?.getTime())
    ) {
      return { subscription: existing, stale: false, tied: true, projection: null }
    }
    // The cancellation reported with a failed renewal does not repeat the grace period.
    const graceRow = stored.find(
      (row) => row.status === 'GRACE_PERIOD' && isProviderSubscriptionEntitled(row)
    )
    if (graceRow && payload.lastEventId && payload.status === 'CANCELED') {
      payload.status = 'GRACE_PERIOD'
      payload.entitlementEnd = revenueCatAccessEnd(
        payload.entitlementEnd ?? null,
        graceRow.entitlementEnd
      )
    }
    const subscription = await tx.providerSubscription.upsert({
      where: { provider_externalId: { provider: payload.provider, externalId } },
      create: { ...payload, environment: payload.environment ?? 'PRODUCTION' },
      update: payload
    })
    if (copies.length > 0) {
      await tx.providerSubscription.updateMany({
        where: {
          provider: 'GOOGLE',
          externalId: { in: copies.map((row) => row.externalId) },
          status: { notIn: ['EXPIRED', 'REVOKED'] }
        },
        data: { status: 'EXPIRED', rawStatus: 'SUPERSEDED_DUPLICATE_STORE_ROW', autoRenew: false }
      })
    }
    if (payload.provider === 'STRIPE' && supersede) {
      await expireSupersededStripeProviderRows(payload.userId, externalId, tx)
    }
    if (payload.provider === 'STRIPE' && isProviderSubscriptionEntitled(subscription)) {
      // Another plan is paid now, so the one kept from the old Stripe account is over.
      await tx.providerSubscription.updateMany({
        where: {
          userId: payload.userId,
          provider: 'STRIPE',
          externalId: { not: externalId },
          rawStatus: OLD_STRIPE_ACCOUNT_STATUS
        },
        data: { status: 'EXPIRED', rawStatus: 'REPLACED_OLD_STRIPE_ACCOUNT', autoRenew: false }
      })
    }
    const projection = await writeCanonicalSubscription(tx, payload.userId)
    return { subscription, stale: false, projection }
  })
  if (projection) await logProviderCollision(input.userId, projection)
  return result
}

/** Tier of a store or Stripe plan already recorded for this user, to end it without its mapping. */
export async function findRecordedTier(
  userId: string,
  provider: SubscriptionProvider,
  externalId: string | null
): Promise<SubscriptionTier | null> {
  if (!externalId) return null
  const row = await prisma.providerSubscription.findFirst({
    where: {
      userId,
      provider,
      OR: [{ externalId }, { externalId: { startsWith: `${externalId}:` } }]
    },
    orderBy: { updatedAt: 'desc' },
    select: { tier: true }
  })
  return row?.tier ?? null
}

/**
 * Store what RevenueCat reports. Stripe decides access for its own subscriptions, so for those
 * only a refund of an identified subscription (`stripeId`) changes the row's access.
 */
export async function recordRevenueCatSubscription(
  input: ProviderSubscriptionInput,
  stripeId: string | null
): Promise<{ subscription: ProviderSubscription | null; stale: boolean; unclear?: boolean }> {
  if (input.provider !== 'STRIPE') return upsertProviderSubscription(input)
  if (input.status === 'REVOKED' && stripeId) {
    return upsertProviderSubscription({ ...input, externalId: stripeId }, { supersede: false })
  }

  const { provider, externalId, managementUrl, lastEventId, metadata } = input
  await prisma.providerSubscription.updateMany({
    where: { userId: input.userId, provider, externalId },
    data: { managementUrl, lastEventId, metadata }
  })
  const subscription = await prisma.providerSubscription.findUnique({
    where: { provider_externalId: { provider, externalId } }
  })
  return { subscription, stale: false }
}

export async function subscriptionSummary(userId: string) {
  await ensureLegacyStripeSubscription(userId)
  const [subscriptions, user, activePromotionalGrant] = await Promise.all([
    prisma.providerSubscription.findMany({
      where: { userId },
      orderBy: [{ tier: 'desc' }, { entitlementEnd: 'desc' }]
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionStatus: true,
        subscriptionPeriodEnd: true,
        trialEndsAt: true
      }
    }),
    getActivePromotionalGrant(userId)
  ])
  const projection = projectProviderSubscriptions(subscriptions)
  const legacyTier = getUserEntitlements({
    ...user,
    promotionalGrantTier: activePromotionalGrant?.tier ?? null
  }).tier
  const ranks = { FREE: 0, SUPPORTER: 1, PRO: 2 }
  const tier = ranks[legacyTier] > ranks[projection.tier] ? legacyTier : projection.tier
  const hasRunningLegacyPlan =
    user.subscriptionTier !== 'FREE' &&
    !isStorePlan(subscriptions, user.subscriptionTier, user.subscriptionPeriodEnd) &&
    (user.subscriptionStatus === 'ACTIVE' ||
      Boolean(user.subscriptionPeriodEnd && new Date() < new Date(user.subscriptionPeriodEnd)))
  return {
    tier,
    hasCollision: projection.hasCollision,
    acquisitionSuppressed:
      projection.valid.length > 0 ||
      user.subscriptionStatus === 'CONTRIBUTOR' ||
      hasRunningLegacyPlan,
    subscriptions: subscriptions.map((item) => ({
      provider: item.provider,
      productId: item.productId,
      tier: item.tier,
      status: item.status,
      entitlementEnd: item.entitlementEnd,
      autoRenew: item.autoRenew,
      managementUrl: item.managementUrl
    }))
  }
}

/** What `missingLegacyStripeRow` reads of a user. */
export const LEGACY_STRIPE_FIELDS = {
  id: true,
  stripeSubscriptionId: true,
  subscriptionTier: true,
  subscriptionStatus: true,
  subscriptionPeriodEnd: true,
  providerSubscriptions: {
    select: { provider: true, tier: true, status: true, entitlementEnd: true }
  }
} as const

/** The row to add for a Stripe plan that is only stored on the user, or null. Writes nothing. */
export function missingLegacyStripeRow(
  user: Prisma.UserGetPayload<{ select: typeof LEGACY_STRIPE_FIELDS }>
) {
  if (!user.stripeSubscriptionId || user.subscriptionTier === 'FREE') return null
  if (user.subscriptionStatus === 'CONTRIBUTOR') return null
  const planHasRow = user.providerSubscriptions.some(
    (row) =>
      row.tier === user.subscriptionTier &&
      row.entitlementEnd?.getTime() === user.subscriptionPeriodEnd?.getTime()
  )
  if (planHasRow) return null
  const status: ProviderSubscriptionStatus =
    user.subscriptionStatus === 'ACTIVE'
      ? 'ACTIVE'
      : user.subscriptionStatus === 'CANCELED'
        ? 'CANCELED'
        : user.subscriptionStatus === 'PAST_DUE'
          ? 'PAST_DUE'
          : 'UNKNOWN'
  return {
    userId: user.id,
    provider: 'STRIPE' as const,
    externalId: user.stripeSubscriptionId,
    productId: `legacy:${user.subscriptionTier.toLowerCase()}`,
    tier: user.subscriptionTier,
    status,
    rawStatus: user.subscriptionStatus,
    entitlementEnd: user.subscriptionPeriodEnd,
    environment: 'PRODUCTION' as const
  }
}

/**
 * Backfill the row of a Stripe subscription that predates provider rows. The user's plan is
 * a projection of all rows, so it is never copied when a row already accounts for it.
 */
export async function ensureLegacyStripeSubscription(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: LEGACY_STRIPE_FIELDS
  })
  if (!user?.stripeSubscriptionId || user.subscriptionTier === 'FREE') return
  const missingRow = missingLegacyStripeRow(user)
  if (missingRow) {
    await prisma.providerSubscription.createMany({ data: [missingRow], skipDuplicates: true })
  }
  const end = user.subscriptionPeriodEnd
  const isFromStore = isStorePlan(user.providerSubscriptions, user.subscriptionTier, end)
  if (user.subscriptionStatus === 'ACTIVE' && !isFromStore && end && end < new Date()) {
    // An active user has access whatever the stored end date. A row copied from that plan must
    // say the same, or the next recompute ends a plan that Stripe never reported as over.
    await prisma.providerSubscription.updateMany({
      where: {
        userId,
        provider: 'STRIPE',
        externalId: user.stripeSubscriptionId,
        productId: { startsWith: 'legacy:' },
        status: 'ACTIVE',
        lastEventAt: null,
        tier: user.subscriptionTier,
        entitlementEnd: end
      },
      data: { entitlementEnd: null }
    })
  }

  // The user's id can lag behind a newer subscription, which an ended row must not displace.
  const liveRow = await prisma.providerSubscription.findFirst({
    where: {
      userId,
      provider: 'STRIPE',
      externalId: user.stripeSubscriptionId,
      status: { notIn: ['EXPIRED', 'REVOKED'] }
    },
    select: { id: true }
  })
  if (liveRow) await expireSupersededStripeProviderRows(userId, user.stripeSubscriptionId)
}

/**
 * Store subscriptions the athlete currently holds through Apple or Google.
 * Stripe rows are excluded on purpose: they are what the web checkout manages.
 */
export async function getActiveStoreSubscriptions(userId: string) {
  const subscriptions = await prisma.providerSubscription.findMany({ where: { userId } })
  return projectProviderSubscriptions(subscriptions).valid.filter(
    (item) => item.provider === 'APPLE' || item.provider === 'GOOGLE'
  )
}

/**
 * Refuse a Stripe purchase while an App Store or Play subscription is live —
 * the athlete would pay twice for the same entitlement and Stripe cannot cancel
 * a store subscription on their behalf.
 */
export async function assertNoActiveStoreSubscription(userId: string) {
  const storeSubscriptions = await getActiveStoreSubscriptions(userId)
  if (storeSubscriptions.length === 0) return

  const provider = storeSubscriptions[0]!.provider
  throw createError({
    statusCode: 409,
    message:
      provider === 'APPLE'
        ? 'Your subscription is billed through the App Store. Manage or cancel it in your Apple ID subscription settings before subscribing on the web, so you are not charged twice.'
        : 'Your subscription is billed through Google Play. Manage or cancel it in your Play Store subscription settings before subscribing on the web, so you are not charged twice.',
    data: {
      code: 'STORE_SUBSCRIPTION_ACTIVE',
      provider
    }
  })
}
