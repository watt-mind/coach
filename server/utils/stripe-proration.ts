import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'
import { resolveStripePlanTier, type StripeTierConfig } from './stripe-plan-tier'
import type { assertPublishedStripePrice } from './stripe-price-catalog'
import { resolveSubscriptionTier } from './subscription-tier'

const TIER_RANK: Record<SubscriptionTier, number> = {
  FREE: 0,
  SUPPORTER: 1,
  PRO: 2
}

/**
 * A higher tier, or a switch to yearly billing, is charged now. Without an invoice, Stripe can
 * leave the first yearly price for the next one, a year later. Other changes credit or debit the
 * next invoice. The texts in `planChangeNotice` (app/utils/pricing.ts) say the same.
 *
 * Null when the subscription's own plan is unknown, so that it can't be changed here.
 */
export async function readProrationBehavior(
  client: Stripe,
  subscription: Stripe.Subscription,
  targetPrice: ReturnType<typeof assertPublishedStripePrice>,
  config: StripeTierConfig
): Promise<'always_invoice' | 'create_prorations' | null> {
  const currentTier = await resolveStripePlanTier(client, subscription, config)
  if (!currentTier) return null
  const targetItem = { price: { id: targetPrice.priceId } } as Stripe.SubscriptionItem
  const targetTier = await resolveSubscriptionTier(targetItem, config, client)

  const isUpgrade = TIER_RANK[targetTier] > TIER_RANK[currentTier]
  const isAnnual = subscription.items.data[0]?.price?.recurring?.interval === 'year'
  return isUpgrade || (targetPrice.interval === 'annual' && !isAnnual)
    ? 'always_invoice'
    : 'create_prorations'
}
