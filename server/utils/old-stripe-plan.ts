import type Stripe from 'stripe'
import type {
  ProviderSubscription,
  ProviderSubscriptionStatus,
  SubscriptionTier,
  User
} from '@prisma/client'
import { isProviderSubscriptionEntitled } from '../../shared/provider-subscriptions'
import { prisma } from './db'
import {
  ensureLegacyStripeSubscription,
  isStorePlan,
  isKeptOldStripeRow,
  OLD_STRIPE_ACCOUNT_STATUS,
  recomputeCanonicalSubscription,
  withUserLock,
  writeCanonicalSubscription
} from './provider-subscriptions'

/**
 * Plans from the Stripe account we used before. Its data is gone, so a paid plan that the current
 * account has no record of was bought there and is kept until another one is paid.
 *
 * How the cases are told apart: the current account answers `resource_missing` for an id it never
 * had. It still returns a customer deleted here, with `deleted: true`, and a subscription that
 * ended here, with its final status. Those end the plan as usual.
 *
 * The provider row of a kept plan is active without an end date, because no renewal will ever
 * move the date, and has `rawStatus` OLD_STRIPE_ACCOUNT_STATUS.
 */

/** `data.code` of the billing portal error for an athlete on a kept plan. */
export const OLD_STRIPE_ACCOUNT_CODE = 'OLD_STRIPE_ACCOUNT'

/** Row id for a plan without a stored subscription id. Stripe does not know it, like the others. */
const placeholderId = (userId: string) => `sub_old_account_${userId}`

export const isUnknownToStripe = (error: any) => error?.code === 'resource_missing'

export async function readStripeCustomer(
  client: Stripe,
  customerId: string
): Promise<'known' | 'deleted' | 'unknown'> {
  try {
    return (await client.customers.retrieve(customerId)).deleted ? 'deleted' : 'known'
  } catch (error) {
    if (!isUnknownToStripe(error)) throw error
    return 'unknown'
  }
}

async function readStripeSubscription(client: Stripe, subscriptionId: string) {
  try {
    return await client.subscriptions.retrieve(subscriptionId)
  } catch (error) {
    if (!isUnknownToStripe(error)) throw error
    return null
  }
}

type StoredPlanUser = Pick<
  User,
  | 'id'
  | 'stripeSubscriptionId'
  | 'subscriptionTier'
  | 'subscriptionStatus'
  | 'subscriptionPeriodEnd'
> & { providerSubscriptions: ProviderSubscription[] }

type StoredPlan = {
  /** `running`: canceled or unpaid, but paid until a date that has not passed. */
  plan: 'kept' | 'running'
  subscriptionId: string | null
  tier: SubscriptionTier
}

/**
 * The stored Stripe plan to keep if Stripe does not know it, or null when it is already over.
 * `knownIds` are subscriptions Stripe does know; pass them when it knows the customer too.
 */
export function findStoredStripePlan(user: StoredPlanUser, knownIds?: string[]): StoredPlan | null {
  const { subscriptionTier: tier, subscriptionStatus: status, providerSubscriptions } = user
  if (status === 'CONTRIBUTOR') return null

  // The user's own fields, and a row copied from them, may show an app store plan instead. That
  // plan ends with its store row, also while the store has not reported its end yet.
  const isCopiedStorePlan = (row: ProviderSubscription) =>
    row.productId.startsWith('legacy:') &&
    !isKeptOldStripeRow(row) &&
    isStorePlan(providerSubscriptions, row.tier, row.entitlementEnd)

  const rows = providerSubscriptions
    .filter(
      (row) =>
        row.provider === 'STRIPE' &&
        !isCopiedStorePlan(row) &&
        row.externalId.startsWith('sub_') &&
        !knownIds?.includes(row.externalId)
    )
    .sort(
      (a, b) =>
        Number(isKeptOldStripeRow(b)) - Number(isKeptOldStripeRow(a)) ||
        Number(b.externalId === user.stripeSubscriptionId) -
          Number(a.externalId === user.stripeSubscriptionId)
    )
  const active = rows.find(
    (row) =>
      row.status === 'ACTIVE' &&
      // An active plan whose end date passed still counts while the user has it.
      (isProviderSubscriptionEntitled(row) || (status === 'ACTIVE' && tier === row.tier))
  )
  if (active) return { plan: 'kept', subscriptionId: active.externalId, tier: active.tier }
  const running = rows.find((row) => isProviderSubscriptionEntitled(row))
  if (running) return { plan: 'running', subscriptionId: running.externalId, tier: running.tier }

  // No row says so; the user's own fields count unless a row accounts for them.
  const subscriptionId = user.stripeSubscriptionId
  if (tier === 'FREE') return null
  if (subscriptionId ? knownIds?.includes(subscriptionId) : knownIds) return null
  if (rows.some((row) => row.externalId === subscriptionId)) return null
  if (isStorePlan(providerSubscriptions, tier, user.subscriptionPeriodEnd)) return null
  if (status === 'ACTIVE') return { plan: 'kept', subscriptionId, tier }
  const end = user.subscriptionPeriodEnd
  return end && end > new Date() ? { plan: 'running', subscriptionId, tier } : null
}

const PLAN_FIELDS = {
  id: true,
  stripeCustomerId: true,
  stripeSubscriptionId: true,
  subscriptionTier: true,
  subscriptionStatus: true,
  subscriptionPeriodEnd: true,
  providerSubscriptions: true
} as const

/** Whether the user's plan is one to keep, for a page that only reads. */
export async function hasKeptOldStripePlan(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: PLAN_FIELDS })
  return Boolean(user && findStoredStripePlan(user)?.plan === 'kept')
}

async function markPlanAsKept(userId: string, expected: StoredPlan, knownIds?: string[]) {
  await withUserLock(userId, async (tx) => {
    // A new subscription may have been paid while Stripe was asked.
    const user = await tx.user.findUnique({ where: { id: userId }, select: PLAN_FIELDS })
    const stored = user && findStoredStripePlan(user, knownIds)
    if (!stored || stored.plan !== 'kept' || stored.subscriptionId !== expected.subscriptionId) {
      return
    }
    const externalId = stored.subscriptionId ?? placeholderId(userId)
    const row = user.providerSubscriptions.find(
      (item) => item.provider === 'STRIPE' && item.externalId === externalId
    )
    if (row && isKeptOldStripeRow(row)) return

    const data = {
      tier: stored.tier,
      status: 'ACTIVE' as const,
      rawStatus: OLD_STRIPE_ACCOUNT_STATUS,
      entitlementEnd: null,
      autoRenew: null,
      // What was stored before, in case the wrong Stripe key was in use.
      metadata: {
        stripeCustomerId: user.stripeCustomerId,
        entitlementEnd: (row?.entitlementEnd ?? user.subscriptionPeriodEnd)?.toISOString() ?? null
      }
    }
    if (row) {
      await tx.providerSubscription.updateMany({
        where: { userId, provider: 'STRIPE', externalId },
        data
      })
    } else {
      await tx.providerSubscription.createMany({
        data: [
          {
            userId,
            provider: 'STRIPE',
            externalId,
            productId: `legacy:${stored.tier.toLowerCase()}`,
            environment: 'PRODUCTION',
            ...data
          }
        ],
        skipDuplicates: true
      })
    }
    await writeCanonicalSubscription(tx, userId)
    // A change scheduled in the old account will not happen.
    await tx.user.update({
      where: { id: userId },
      data: { pendingSubscriptionTier: null, pendingSubscriptionPeriodEnd: null }
    })
  })
}

export type OldStripePlanResult =
  | { plan: 'kept' | 'running' }
  /** The current account does know the subscription, and shows it as paid. */
  | { plan: 'live'; subscription: Stripe.Subscription }

/**
 * Call when Stripe does not know the user's customer, or shows no paid subscription for it
 * (then with `knownIds`). Returns null when the stored plan is over, so that the caller ends it;
 * otherwise the plan must stay as it is stored. `write: false` changes nothing.
 */
export async function keepOldStripePlan(
  client: Stripe,
  userId: string,
  { knownIds, write = true }: { knownIds?: string[]; write?: boolean } = {}
): Promise<OldStripePlanResult | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: PLAN_FIELDS })
  const stored = user && findStoredStripePlan(user, knownIds)
  if (!stored) return null

  const { subscriptionId } = stored
  if (subscriptionId && subscriptionId !== placeholderId(userId)) {
    const subscription = await readStripeSubscription(client, subscriptionId)
    if (subscription) {
      const isPaid = ['active', 'trialing', 'past_due'].includes(subscription.status)
      if (write) {
        // Known after all, for example after a wrong Stripe key was corrected.
        const { count } = await prisma.providerSubscription.updateMany({
          where: {
            userId,
            provider: 'STRIPE',
            externalId: subscriptionId,
            rawStatus: OLD_STRIPE_ACCOUNT_STATUS
          },
          data: {
            rawStatus: subscription.status,
            ...(isPaid ? {} : { status: 'EXPIRED' as const, autoRenew: false })
          }
        })
        if (count > 0 && !isPaid) await recomputeCanonicalSubscription(userId)
      }
      return isPaid ? { plan: 'live', subscription } : null
    }
  }

  if (write) {
    if (stored.plan === 'kept') await markPlanAsKept(userId, stored, knownIds)
    // A recompute would drop a plan that has no row yet.
    else if (stored.subscriptionId) await ensureLegacyStripeSubscription(userId)
    else await preservePaidPlanWithoutStripeData(userId)
  }
  return { plan: stored.plan }
}

/**
 * Keep a paid plan stored only on the user record when no Stripe subscription id is stored,
 * so store webhooks and reconciliation do not overwrite it. Reuses OLD_STRIPE_ACCOUNT_STATUS.
 */
export async function preservePaidPlanWithoutStripeData(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: PLAN_FIELDS })
  if (!user || user.stripeSubscriptionId) return
  if (user.subscriptionTier === 'FREE' || user.subscriptionStatus === 'CONTRIBUTOR') return
  // A row that is running, or that the user's own fields were copied from, accounts for the plan.
  const periodEnd = user.subscriptionPeriodEnd?.getTime()
  const accountsForPlan = user.providerSubscriptions.some(
    (row) =>
      row.provider === 'STRIPE' &&
      (isProviderSubscriptionEntitled(row) ||
        (row.tier === user.subscriptionTier && row.entitlementEnd?.getTime() === periodEnd))
  )
  if (accountsForPlan) return

  const stored = findStoredStripePlan(user)
  if (!stored || stored.subscriptionId) return

  if (stored.plan === 'kept') {
    await markPlanAsKept(userId, stored)
    return
  }

  const status: ProviderSubscriptionStatus =
    user.subscriptionStatus === 'CANCELED'
      ? 'CANCELED'
      : user.subscriptionStatus === 'PAST_DUE'
        ? 'PAST_DUE'
        : 'UNKNOWN'
  await prisma.providerSubscription.createMany({
    data: [
      {
        userId,
        provider: 'STRIPE',
        externalId: placeholderId(userId),
        productId: `legacy:${stored.tier.toLowerCase()}`,
        tier: stored.tier,
        status,
        rawStatus: OLD_STRIPE_ACCOUNT_STATUS,
        entitlementEnd: user.subscriptionPeriodEnd,
        environment: 'PRODUCTION'
      }
    ],
    skipDuplicates: true
  })
}
