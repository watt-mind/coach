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
  ensureLegacyStripeSubscription,
  missingLegacyStripeRow,
  findKeptOldStripeRow,
  isKeptOldStripeRow,
  recomputeCanonicalSubscription,
  releaseStripeSubscriptionId,
  upsertProviderSubscription
} from './provider-subscriptions'
import { getSubscriptionEntitlementEnd, isSubscriptionEnding } from './stripe-subscription-period'
import { getPriceProductId } from './subscription-tier'

const ENDED: ProviderSubscriptionStatus[] = ['EXPIRED', 'REVOKED']

function mapStripeStatus(subscription: Stripe.Subscription): ProviderSubscriptionStatus {
  if (isSubscriptionEnding(subscription)) return 'CANCELED'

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
    rawStatus: subscription.status as string,
    entitlementEnd: getSubscriptionEntitlementEnd(subscription),
    autoRenew: !isSubscriptionEnding(subscription),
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
 * An ended or unpaid subscription must not take over the user's subscription id, or expire
 * RevenueCat copies, while another one is still paid for.
 */
export async function hasOtherPaidStripeSubscription(userId: string, externalId: string) {
  const others = await prisma.providerSubscription.findMany({
    where: { userId, provider: 'STRIPE', externalId: { not: externalId, startsWith: 'sub_' } }
  })
  return projectProviderSubscriptions(others).valid.length > 0
}

/** Ids of the subscriptions Stripe reports as over. */
export function endedStripeSubscriptionIds(subscriptions: Stripe.Subscription[]) {
  return subscriptions
    .filter((item) => ['canceled', 'incomplete_expired'].includes(item.status))
    .map((item) => item.id)
}

/**
 * When a sync read Stripe, comparable with webhook event times. Those are whole seconds, so
 * rounding down keeps an event from the same second from being dropped as stale.
 */
export function stripeSyncTime() {
  return new Date(Math.floor(Date.now() / 1000) * 1000)
}

function expireStripeRows(
  userId: string,
  externalId: { in: string[] } | { notIn: string[] },
  syncedAt: Date
) {
  return prisma.providerSubscription.updateMany({
    where: {
      userId,
      provider: 'STRIPE',
      externalId,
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
}

/**
 * End only the subscriptions Stripe reports as over, for a sync that cannot tell the current plan.
 * Returns whether the user's own subscription was one of them.
 */
export async function endStripeSubscriptions(userId: string, endedIds: string[], syncedAt: Date) {
  if (endedIds.length === 0) return false
  // The plan can be stored on the user only.
  await ensureLegacyStripeSubscription(userId)
  const { count } = await expireStripeRows(userId, { in: endedIds }, syncedAt)
  if (count > 0) await recomputeCanonicalSubscription(userId)

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { stripeSubscriptionId: true }
  })
  const currentId = user?.stripeSubscriptionId
  if (!currentId || !endedIds.includes(currentId)) return false
  await releaseStripeSubscriptionId(userId, currentId)
  return true
}

/**
 * Store what Stripe reports as the user's subscription (null: none left) and recompute their
 * access from all providers. Next to a current subscription only the rows in `endedIds` are
 * expired. Rows written by a webhook after `syncedAt` are kept. `others` are further
 * subscriptions that Stripe shows as paid; the highest tier wins. A plan kept from the old Stripe
 * account stays, with its subscription id, until a paid one replaces it.
 */
export async function recordStripeSubscription(
  userId: string,
  state: StripeProviderState | null,
  syncedAt: Date,
  endedIds: string[] = [],
  paymentSettled = false,
  others: { state: StripeProviderState; paymentSettled: boolean }[] = []
) {
  for (const other of others) {
    await upsertProviderSubscription(
      { userId, ...other.state, lastEventAt: syncedAt },
      { supersede: false, paymentSettled: other.paymentSettled }
    )
  }
  if (!state || endedIds.length > 0) {
    const keptId = state ? undefined : (await findKeptOldStripeRow(userId))?.externalId
    const keptIds = keptId && !endedIds.includes(keptId) ? [keptId] : []
    await expireStripeRows(userId, state ? { in: endedIds } : { notIn: keptIds }, syncedAt)
  }
  if (state) {
    const { stale } = await upsertProviderSubscription(
      { userId, ...state, lastEventAt: syncedAt },
      { paymentSettled }
    )
    if (stale) {
      await recomputeCanonicalSubscription(userId)
      return
    }
    const keptRow = await findKeptOldStripeRow(userId)
    if (keptRow && keptRow.externalId !== state.externalId) return
  } else {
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

/**
 * What `recordStripeSubscription` would leave on the user, and whether that differs from now.
 * Not for a plan kept from the old Stripe account, unless Stripe shows a paid one to replace it.
 */
export function previewStripeSubscription(
  user: Pick<
    User,
    'subscriptionTier' | 'subscriptionStatus' | 'subscriptionPeriodEnd' | 'stripeSubscriptionId'
  >,
  rows: ProviderSubscription[],
  state: StripeProviderState | null,
  endedIds: string[] = [],
  others: StripeProviderState[] = []
) {
  const otherIds = others.map((item) => item.externalId)
  const isOtherSubscription = (row: ProviderSubscription) =>
    state !== null &&
    row.externalId.startsWith('sub_') &&
    row.externalId !== state.externalId &&
    !endedIds.includes(row.externalId) &&
    !isKeptOldStripeRow(row)
  const expected = {
    ...canonicalSubscriptionFields(
      projectProviderSubscriptions([
        ...rows.filter(
          (row) =>
            row.provider !== 'STRIPE' ||
            (isOtherSubscription(row) && !otherIds.includes(row.externalId))
        ),
        ...others,
        ...(state ? [state] : [])
      ])
    ),
    stripeSubscriptionId: state?.externalId ?? null
  }
  const liveRows = rows.filter(
    (row) => row.provider === 'STRIPE' && !ENDED.includes(row.status) && !isOtherSubscription(row)
  )
  const rowMatches =
    state && !ENDED.includes(state.status)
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

/** What `endStripeSubscriptions` would leave on the user, or null when it would end nothing. */
export function previewEndedStripeSubscriptions(
  user: Pick<
    User,
    | 'id'
    | 'subscriptionTier'
    | 'subscriptionStatus'
    | 'subscriptionPeriodEnd'
    | 'stripeSubscriptionId'
  >,
  rows: ProviderSubscription[],
  endedIds: string[]
) {
  const isEnded = (row: Pick<ProviderSubscription, 'provider' | 'externalId'>) =>
    row.provider === 'STRIPE' && endedIds.includes(row.externalId)
  const endsOwn = endedIds.includes(user.stripeSubscriptionId ?? '')
  if (!endsOwn && !rows.some((row) => isEnded(row) && !ENDED.includes(row.status))) return null

  const missingRow = missingLegacyStripeRow({ ...user, providerSubscriptions: rows })
  const left = [...rows, ...(missingRow ? [missingRow] : [])].filter((row) => !isEnded(row))
  return canonicalSubscriptionFields(projectProviderSubscriptions(left))
}

function sameDate(a: Date | null, b: Date | null) {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null)
}
