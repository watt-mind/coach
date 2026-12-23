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

const UNPAID_STATUSES: Stripe.Subscription.Status[] = [
  'unpaid',
  'incomplete',
  'incomplete_expired',
  'paused'
]

/**
 * The date to store as the end of paid access. Entitlement checks grant the tier until this
 * date whatever the status, so a subscription without a paid period must not carry one.
 */
export function getSubscriptionEntitlementEnd(subscription: Stripe.Subscription): Date | null {
  if (UNPAID_STATUSES.includes(subscription.status)) return null
  return getSubscriptionPeriodEnd(subscription)
}
