import type Stripe from 'stripe'

/**
 * Current Stripe API versions report the billing period on each subscription item;
 * older payloads carry it on the subscription itself. Uses the first item, the same
 * one that decides tier and product.
 */
export function getSubscriptionPeriodEnd(subscription: Stripe.Subscription): Date | null {
  const seconds =
    subscription.items.data[0]?.current_period_end ?? (subscription as any).current_period_end
  return seconds ? new Date(seconds * 1000) : null
}
