import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'
import { prisma } from './db'
import { ensureLegacyStripeSubscription } from './provider-subscriptions'
import { resolveSubscriptionTier } from './subscription-tier'

export type StripeTierConfig = Parameters<typeof resolveSubscriptionTier>[1]

/** Whether a failed tier lookup says that Stripe could not be read, not that the plan is unknown. */
export function isStripeReadError(error: any) {
  return Boolean(error?.type) && error.type !== 'StripeInvalidRequestError'
}

async function findRecordedStripeTier(subscriptionId: string) {
  const where = { provider_externalId: { provider: 'STRIPE' as const, externalId: subscriptionId } }
  const row = await prisma.providerSubscription.findUnique({ where, select: { tier: true } })
  if (row) return row.tier

  // A plan stored before provider rows existed is only on the user.
  const user = await prisma.user.findUnique({
    where: { stripeSubscriptionId: subscriptionId },
    select: { id: true }
  })
  if (!user) return null
  await ensureLegacyStripeSubscription(user.id)
  return (
    (await prisma.providerSubscription.findUnique({ where, select: { tier: true } }))?.tier ?? null
  )
}

/**
 * The tier a Stripe subscription gives: the one of its configured product, otherwise the one we
 * already recorded for it. Null when it is neither, for example a plan of another application in
 * the shared Stripe account; the caller must then leave stored plans as they are.
 */
export async function resolveStripePlanTier(
  client: Stripe,
  subscription: Pick<Stripe.Subscription, 'id' | 'items'>,
  config: StripeTierConfig
): Promise<SubscriptionTier | null> {
  try {
    return await resolveSubscriptionTier(subscription.items?.data[0], config, client)
  } catch (error: any) {
    if (isStripeReadError(error)) throw error
    const recordedTier = await findRecordedStripeTier(subscription.id)
    console.error(
      recordedTier
        ? `Stripe subscription ${subscription.id} keeps its recorded tier ${recordedTier}: ${error.message}`
        : `Stripe subscription ${subscription.id} gives no plan: ${error.message}`
    )
    return recordedTier
  }
}

/** The subscriptions that give one of our plans, and whether another one is live as well. */
export async function readStripePlans(
  client: Stripe,
  subscriptions: Stripe.Subscription[],
  config: StripeTierConfig
) {
  const plans: { subscription: Stripe.Subscription; tier: SubscriptionTier }[] = []
  let hasUnknownLive = false
  for (const subscription of subscriptions) {
    if (['canceled', 'incomplete_expired'].includes(subscription.status)) continue
    const tier = await resolveStripePlanTier(client, subscription, config)
    if (tier) plans.push({ subscription, tier })
    else if (['active', 'trialing', 'past_due'].includes(subscription.status)) hasUnknownLive = true
  }
  return { plans, hasUnknownLive }
}
