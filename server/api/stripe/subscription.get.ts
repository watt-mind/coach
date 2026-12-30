import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import { hasKeptOldStripePlan, isUnknownToStripe } from '../../utils/old-stripe-plan'
import { findKeptOldStripeRow } from '../../utils/provider-subscriptions'
import { resolveStripePlanTier } from '../../utils/stripe-plan-tier'
import {
  getSubscriptionPeriodEnd,
  isSubscriptionEnding
} from '../../utils/stripe-subscription-period'

export type CurrentSubscriptionInfo = {
  /** The plan of a running subscription; `change-plan.post.ts` compares with the same one. */
  tier: SubscriptionTier | null
  priceId: string | null
  interval: 'monthly' | 'annual' | null
  /** Major units, matching what the pricing UI renders. */
  amount: number | null
  currency: string | null
  /** What the next invoice charges, with discounts and credits. Null when that is not known. */
  nextPayment: number | null
  cancelAtPeriodEnd: boolean
  currentPeriodEnd: string | null
  status: string | null
  /** The plan is kept from the old Stripe account, so there is nothing to bill or manage. */
  oldStripeAccount: boolean
}

const EMPTY: CurrentSubscriptionInfo = {
  tier: null,
  priceId: null,
  interval: null,
  amount: null,
  currency: null,
  nextPayment: null,
  cancelAtPeriodEnd: false,
  currentPeriodEnd: null,
  status: null,
  oldStripeAccount: false
}

async function readRunningTier(subscription: Stripe.Subscription) {
  if (!['active', 'trialing', 'past_due'].includes(subscription.status)) return null
  try {
    return await resolveStripePlanTier(stripe, subscription, useRuntimeConfig())
  } catch (error) {
    // The page still shows the price and the renewal date, with the stored plan.
    console.error('[stripe] Failed to read the plan of the current subscription', error)
    return null
  }
}

async function readNextPayment(subscription: Stripe.Subscription) {
  if (!['active', 'trialing'].includes(subscription.status)) return null
  if (isSubscriptionEnding(subscription)) return null
  try {
    const invoice = await stripe.invoices.createPreview({ subscription: subscription.id })
    return invoice.amount_due / 100
  } catch (error) {
    // The page still shows the price of the plan.
    console.error('[stripe] Failed to preview the next invoice', error)
    return null
  }
}

/**
 * What the athlete is actually being billed, straight from Stripe.
 *
 * The User record stores no price id, so the UI could not tell monthly from
 * annual — which is why the plan grid disabled the annual card as "current
 * plan" for monthly subscribers, and why the billing page could show a renewal
 * date but never an amount.
 */
export default defineEventHandler(async (event): Promise<CurrentSubscriptionInfo> => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  if (session.user.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Billing is not available while acting as an athlete'
    })
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { stripeSubscriptionId: true }
  })

  if (await findKeptOldStripeRow(session.user.id)) return { ...EMPTY, oldStripeAccount: true }

  if (!user?.stripeSubscriptionId) return EMPTY

  try {
    const subscription = await stripe.subscriptions.retrieve(user.stripeSubscriptionId)
    const item = subscription.items.data[0]
    const price = item?.price
    if (!price) return EMPTY

    const recurring = price.recurring
    const interval =
      recurring?.interval === 'year' ? 'annual' : recurring?.interval === 'month' ? 'monthly' : null
    const periodEnd = getSubscriptionPeriodEnd(subscription)

    const [tier, nextPayment] = await Promise.all([
      readRunningTier(subscription),
      readNextPayment(subscription)
    ])

    return {
      tier,
      priceId: price.id,
      interval,
      amount: price.unit_amount == null ? null : price.unit_amount / 100,
      currency: price.currency ?? null,
      nextPayment,
      cancelAtPeriodEnd: isSubscriptionEnding(subscription),
      currentPeriodEnd: periodEnd?.toISOString() ?? null,
      status: subscription.status ?? null,
      oldStripeAccount: false
    }
  } catch (error) {
    if (isUnknownToStripe(error)) {
      return { ...EMPTY, oldStripeAccount: await hasKeptOldStripePlan(session.user.id) }
    }
    // A stale subscription id must not break the billing page.
    console.error('[stripe] Failed to load current subscription', error)
    return EMPTY
  }
})
