import type Stripe from 'stripe'
import type {
  ProviderSubscription,
  ProviderSubscriptionStatus,
  SubscriptionTier,
  User
} from '@prisma/client'
import { projectProviderSubscriptions } from '../../shared/provider-subscriptions'
import { prisma } from './db'
import {
  canonicalSubscriptionFields,
  recomputeCanonicalSubscription,
  upsertProviderSubscription
} from './provider-subscriptions'
import { getSubscriptionEntitlementEnd } from './stripe-subscription-period'
import { getPriceProductId } from './subscription-tier'

const ENDED: ProviderSubscriptionStatus[] = ['EXPIRED', 'REVOKED']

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
    where: { userId, provider: 'STRIPE', externalId: { not: externalId, startsWith: 'sub_' } }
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
    data: { stripeSubscriptionId: state?.externalId ?? null }
  })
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
