import type Stripe from 'stripe'
import type { SubscriptionTier, User } from '@prisma/client'
import { isProviderSubscriptionEntitled } from '../../shared/provider-subscriptions'
import { prisma } from './db'
import { keepOldStripePlan, readStripeCustomer } from './old-stripe-plan'
import {
  ensureLegacyStripeSubscription,
  withUserLock,
  writeCanonicalSubscription
} from './provider-subscriptions'

const lifetimeFields = {
  id: true,
  email: true,
  subscriptionTier: true,
  subscriptionStatus: true,
  subscriptionPeriodEnd: true
} as const

export function isLifetimeSubscriber(user: Pick<User, 'subscriptionStatus'>): boolean {
  return user.subscriptionStatus === 'CONTRIBUTOR'
}

/** Mark a plan from the old Stripe account, whose stored end date would otherwise end it. */
async function markOldStripePlan(client: Stripe, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { stripeCustomerId: true }
  })
  const customer = user?.stripeCustomerId
    ? await readStripeCustomer(client, user.stripeCustomerId)
    : 'unknown'
  // A deleted customer's plan is over. For a known one, only an unknown subscription id counts.
  if (customer === 'deleted') return
  await keepOldStripePlan(client, userId, customer === 'known' ? { knownIds: [] } : {})
}

/**
 * Without a Stripe `client`, a plan from the old Stripe account must have been marked before (see
 * `old-stripe-plan.ts`), or it can be over when lifetime access is revoked.
 */
export async function grantLifetimeSubscription(
  userId: string,
  tier: Extract<SubscriptionTier, 'PRO' | 'SUPPORTER'> = 'PRO',
  client?: Stripe
) {
  if (client) await markOldStripePlan(client, userId)
  // The user's fields can be the only record of a paid plan, which outlives lifetime access.
  await ensureLegacyStripeSubscription(userId)
  return prisma.user.update({
    where: { id: userId },
    data: {
      subscriptionTier: tier,
      subscriptionStatus: 'CONTRIBUTOR',
      subscriptionPeriodEnd: null
    },
    select: lifetimeFields
  })
}

/** Ends lifetime access. A plan that is still paid takes over. */
export async function revokeLifetimeSubscription(userId: string) {
  return withUserLock(userId, async (tx) => {
    const { stripeSubscriptionId } = await tx.user.update({
      where: { id: userId },
      data: { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null },
      select: { stripeSubscriptionId: true }
    })
    await writeCanonicalSubscription(tx, userId)

    const rows = await tx.providerSubscription.findMany({
      where: { userId, provider: 'STRIPE', externalId: { startsWith: 'sub_' } },
      orderBy: { createdAt: 'desc' }
    })
    const paidIds = rows
      .filter((row) => isProviderSubscriptionEntitled(row))
      .map((row) => row.externalId)
    return tx.user.update({
      where: { id: userId },
      data:
        paidIds.length > 0 && !paidIds.includes(stripeSubscriptionId ?? '')
          ? { stripeSubscriptionId: paidIds[0] }
          : {},
      select: lifetimeFields
    })
  })
}

export function stripeBillingResetData(isLifetime: boolean) {
  if (isLifetime) {
    return {
      stripeCustomerId: null,
      stripeSubscriptionId: null
    }
  }

  return {
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    subscriptionTier: 'FREE' as const,
    subscriptionStatus: 'NONE' as const,
    subscriptionPeriodEnd: null,
    pendingSubscriptionTier: null,
    pendingSubscriptionPeriodEnd: null
  }
}
