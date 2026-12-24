import type Stripe from 'stripe'
import type {
  ProviderSubscription,
  ProviderSubscriptionStatus,
  SubscriptionTier,
  User
} from '@prisma/client'
import { resolveEffectiveTier } from '../../shared/effective-tier'
import {
  isProviderSubscriptionEntitled,
  projectProviderSubscriptions
} from '../../shared/provider-subscriptions'
import { prisma } from './db'
import {
  canonicalSubscriptionFields,
  recomputeCanonicalSubscription,
  upsertProviderSubscription
} from './provider-subscriptions'
import { getSubscriptionEntitlementEnd } from './stripe-subscription-period'
import { getPriceProductId } from './subscription-tier'

const ENDED: ProviderSubscriptionStatus[] = ['EXPIRED', 'REVOKED']

/** `rawStatus` of a plan that Stripe confirmed not to know. */
const EARLIER_ACCOUNT_STATUS = 'OLD_STRIPE_ACCOUNT_KEPT'

function mapStripeStatus(subscription: Stripe.Subscription): ProviderSubscriptionStatus {
  if (subscription.cancel_at_period_end) return 'CANCELED'

  switch (subscription.status) {
    case 'active':
    case 'trialing':
      return 'ACTIVE'
    case 'canceled':
    case 'unpaid':
      return 'CANCELED'
    default:
      return 'PAST_DUE'
  }
}

/** The provider row that represents a Stripe subscription. */
export function toStripeProviderState(subscription: Stripe.Subscription, tier: SubscriptionTier) {
  return {
    provider: 'STRIPE' as const,
    externalId: subscription.id,
    productId:
      getPriceProductId((subscription.items.data[0]?.price?.product as any) ?? null) ||
      '(unknown-product)',
    tier,
    status: mapStripeStatus(subscription),
    rawStatus: subscription.status,
    entitlementEnd: getSubscriptionEntitlementEnd(subscription),
    autoRenew: !subscription.cancel_at_period_end,
    environment: subscription.livemode ? ('PRODUCTION' as const) : ('SANDBOX' as const)
  }
}

export type StripeProviderState = ReturnType<typeof toStripeProviderState>

const CURRENT_STATUS_PRIORITY: Stripe.Subscription.Status[][] = [
  ['active', 'trialing'],
  ['past_due'],
  ['incomplete'],
  ['unpaid', 'paused']
]

/** The newest subscription in the best state, or undefined when all of them have ended. */
export function findCurrentStripeSubscription(subscriptions: Stripe.Subscription[]) {
  const newestFirst = [...subscriptions].sort((a, b) => b.created - a.created)
  for (const statuses of CURRENT_STATUS_PRIORITY) {
    const match = newestFirst.find((item) => statuses.includes(item.status))
    if (match) return match
  }
}

/**
 * Only one Stripe row per user stays live, so recording an ended or unpaid subscription
 * would displace another one that is still paid for.
 */
export async function hasOtherPaidStripeSubscription(userId: string, externalId: string) {
  const others = await prisma.providerSubscription.findMany({
    where: {
      userId,
      provider: 'STRIPE',
      externalId: { not: externalId, startsWith: 'sub_' }
    }
  })
  return projectProviderSubscriptions(others).valid.length > 0
}

/**
 * When a sync read Stripe, comparable with webhook event times. Those are whole seconds, so
 * rounding down keeps an event from the same second from being dropped as stale.
 */
export function stripeSyncTime() {
  return new Date(Math.floor(Date.now() / 1000) * 1000)
}

/**
 * Store what Stripe reports as the user's subscription (null: none left) and recompute their
 * access from all providers. Rows written by a webhook after `syncedAt` are kept.
 */
export async function recordStripeSubscription(
  userId: string,
  state: StripeProviderState | null,
  syncedAt: Date
) {
  if (state) {
    const { stale } = await upsertProviderSubscription({ userId, ...state, lastEventAt: syncedAt })
    if (stale) {
      await recomputeCanonicalSubscription(userId)
      return
    }
  } else {
    await prisma.providerSubscription.updateMany({
      where: {
        userId,
        provider: 'STRIPE',
        status: { notIn: ENDED },
        OR: [{ lastEventAt: null }, { lastEventAt: { lt: syncedAt } }]
      },
      data: {
        status: 'EXPIRED',
        rawStatus: 'ENDED_IN_STRIPE',
        entitlementEnd: null,
        autoRenew: false,
        lastEventAt: syncedAt
      }
    })
    await recomputeCanonicalSubscription(userId)
    const newerRow = await prisma.providerSubscription.findFirst({
      where: { userId, provider: 'STRIPE', status: { notIn: ENDED } }
    })
    if (newerRow) return
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      stripeSubscriptionId: state?.externalId ?? null,
      ...(state ? {} : { pendingSubscriptionTier: null, pendingSubscriptionPeriodEnd: null })
    }
  })
}

/**
 * Whether a plan stored without its source is one from an app store. A store plan that has ended
 * says nothing about another plan of its tier, unless the end date shows they are the same.
 */
function isStorePlan(rows: ProviderSubscription[], tier: SubscriptionTier, end: Date | null) {
  return rows.some(
    (item) =>
      item.provider !== 'STRIPE' &&
      item.tier === tier &&
      (!ENDED.includes(item.status) ||
        (end !== null && item.entitlementEnd?.getTime() === end.getTime()))
  )
}

type EarlierPlan = { externalId: string; tier: SubscriptionTier; isActive: boolean }

/** The stored plan that Stripe would have to know about, unless it is from the earlier account. */
async function findStoredStripePlan(userId: string, subscriptions: Stripe.Subscription[]) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      stripeSubscriptionId: true,
      subscriptionTier: true,
      subscriptionStatus: true,
      subscriptionPeriodEnd: true,
      providerSubscriptions: true
    }
  })
  if (!user || user.subscriptionStatus === 'CONTRIBUTOR') return null
  if (resolveEffectiveTier(user) === 'FREE') return null
  const rows = user.providerSubscriptions
  const id = user.stripeSubscriptionId

  const kept = rows.find(
    (item) => item.rawStatus === EARLIER_ACCOUNT_STATUS && isProviderSubscriptionEntitled(item)
  )
  if (kept) {
    return { externalId: kept.externalId, tier: kept.tier, isActive: true } satisfies EarlierPlan
  }

  // Its own row knows the plan best: the user's fields can show a store plan instead. That is also
  // true for a row that was copied from those fields.
  const row = rows.find((item) => item.provider === 'STRIPE' && item.externalId === id)
  const tier = row?.tier ?? user.subscriptionTier
  const isCopied = !row || row.productId.startsWith('legacy:')
  const end = row ? row.entitlementEnd : user.subscriptionPeriodEnd
  if (isCopied && isStorePlan(rows, tier, end)) return null

  if (row) {
    const isActive = row.status === 'ACTIVE'
    if (!isActive && !isProviderSubscriptionEntitled(row)) return null
    return { externalId: row.externalId, tier, isActive } satisfies EarlierPlan
  }

  // A paid user we know nothing else about.
  const hasStripeData = subscriptions.length > 0 || rows.some((item) => item.provider === 'STRIPE')
  if (!id && hasStripeData) return null
  return {
    externalId: id ?? `sub_old_account_${userId}`,
    tier,
    isActive: user.subscriptionStatus === 'ACTIVE'
  } satisfies EarlierPlan
}

/**
 * Keep the plan of an athlete who subscribed in our earlier Stripe account, whose data is gone.
 * Returns the kept tier, or null when Stripe knows the subscription or there is no such plan.
 *
 * A subscription that ended in the current account can still be read there, so one that Stripe has
 * never heard of comes from the earlier account. An active plan is stored without an end date, so
 * that events of other subscriptions do not end it. A canceled one still ends on its date.
 */
export async function keepEarlierStripeAccountPlan(
  client: Stripe,
  userId: string,
  subscriptions: Stripe.Subscription[],
  syncedAt: Date,
  { dryRun = false } = {}
): Promise<SubscriptionTier | null> {
  const plan = await findStoredStripePlan(userId, subscriptions)
  if (!plan) return null

  if (subscriptions.some((item) => item.id === plan.externalId)) return null
  if (plan.externalId.startsWith('sub_')) {
    try {
      await client.subscriptions.retrieve(plan.externalId)
      return null
    } catch (error: any) {
      if (error?.code !== 'resource_missing') throw error
    }
  }
  if (dryRun || !plan.isActive) return plan.tier

  // A checkout may have been completed while Stripe was asked.
  const latest = await findStoredStripePlan(userId, subscriptions)
  const isReplaced =
    latest?.externalId !== plan.externalId ||
    (await hasOtherPaidStripeSubscription(userId, plan.externalId))
  if (isReplaced) return plan.tier

  await upsertProviderSubscription(
    {
      userId,
      provider: 'STRIPE',
      externalId: plan.externalId,
      productId: `legacy:${plan.tier.toLowerCase()}`,
      tier: plan.tier,
      status: 'ACTIVE',
      rawStatus: EARLIER_ACCOUNT_STATUS,
      entitlementEnd: null,
      autoRenew: null,
      lastEventAt: syncedAt
    },
    { supersede: false }
  )
  await prisma.user.update({
    where: { id: userId },
    data: { pendingSubscriptionTier: null, pendingSubscriptionPeriodEnd: null }
  })
  return plan.tier
}

/** What `recordStripeSubscription` would leave on the user, and whether that differs from now. */
export function previewStripeSubscription(
  user: Pick<
    User,
    'subscriptionTier' | 'subscriptionStatus' | 'subscriptionPeriodEnd' | 'stripeSubscriptionId'
  >,
  rows: ProviderSubscription[],
  state: StripeProviderState | null
) {
  const expected = {
    ...canonicalSubscriptionFields(
      projectProviderSubscriptions([
        ...rows.filter((row) => row.provider !== 'STRIPE'),
        ...(state ? [state] : [])
      ])
    ),
    stripeSubscriptionId: state?.externalId ?? null
  }
  const liveRows = rows.filter((row) => row.provider === 'STRIPE' && !ENDED.includes(row.status))
  const rowMatches = state
    ? liveRows.length === 1 &&
      liveRows[0]!.externalId === state.externalId &&
      liveRows[0]!.tier === state.tier &&
      liveRows[0]!.status === state.status &&
      sameDate(liveRows[0]!.entitlementEnd, state.entitlementEnd)
    : liveRows.length === 0

  return {
    expected,
    hasMismatch:
      !rowMatches ||
      user.subscriptionTier !== expected.subscriptionTier ||
      user.subscriptionStatus !== expected.subscriptionStatus ||
      user.stripeSubscriptionId !== expected.stripeSubscriptionId ||
      !sameDate(user.subscriptionPeriodEnd, expected.subscriptionPeriodEnd)
  }
}

function sameDate(a: Date | null, b: Date | null) {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null)
}
