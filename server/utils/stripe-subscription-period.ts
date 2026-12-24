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

/**
 * Whether the subscription ends instead of renewing. The billing portal sets `cancel_at` for
 * subscriptions in flexible billing mode and leaves `cancel_at_period_end` false. With a
 * `cancel_at` after the current period the subscription still renews, so it isn't ending yet.
 */
export function isSubscriptionEnding(subscription: Stripe.Subscription): boolean {
  if (subscription.cancel_at_period_end) return true
  if (!subscription.cancel_at) return false
  const periodEnd = getSubscriptionPeriodEnd(subscription)
  return !periodEnd || subscription.cancel_at * 1000 <= periodEnd.getTime()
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
  const periodEnd = getSubscriptionPeriodEnd(subscription)
  // A cancellation can also be set for a day within the period
  const isCutShort = subscription.cancel_at && isSubscriptionEnding(subscription)
  return isCutShort ? new Date(subscription.cancel_at! * 1000) : periodEnd
}
