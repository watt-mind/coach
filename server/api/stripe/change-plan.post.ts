import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'
import { z } from 'zod/v3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import { isLifetimeSubscriber, stripeBillingResetData } from '../../utils/lifetime-subscription'
import { isUnknownToStripe, keepOldStripePlan } from '../../utils/old-stripe-plan'
import { assertNoActiveStoreSubscription } from '../../utils/provider-subscriptions'
import { resolveSubscriptionTier } from '../../utils/subscription-tier'
import { assertPublishedStripePrice } from '../../utils/stripe-price-catalog'

const changePlanSchema = z.object({
  priceId: z.string(),
  // Client hint only — proration is decided from tier ranks below so same-tier
  // interval switches cannot be mis-labeled as immediate-charge upgrades.
  direction: z.enum(['upgrade', 'downgrade']).optional().default('upgrade')
})

const TIER_RANK: Record<SubscriptionTier, number> = {
  FREE: 0,
  SUPPORTER: 1,
  PRO: 2
}

/**
 * True tier upgrades invoice the prorated difference immediately.
 * Same-tier interval switches and downgrades credit/debit the next invoice.
 */
function prorationBehaviorForTiers(
  currentTier: SubscriptionTier,
  targetTier: SubscriptionTier
): 'always_invoice' | 'create_prorations' {
  return TIER_RANK[targetTier] > TIER_RANK[currentTier] ? 'always_invoice' : 'create_prorations'
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  if (session.user.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Billing is not available while acting as an athlete'
    })
  }
  const userId = session.user.id

  // Validate request body
  const body = await readBody(event)
  const { priceId } = changePlanSchema.parse(body)
  const config = useRuntimeConfig()
  assertPublishedStripePrice(priceId, config.public)

  // Get user with Stripe subscription ID
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      stripeSubscriptionId: true,
      subscriptionTier: true,
      stripeCustomerId: true,
      subscriptionStatus: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  if (isLifetimeSubscriber(user)) {
    throw createError({
      statusCode: 409,
      message: 'Lifetime access cannot be changed through Stripe billing.'
    })
  }

  await assertNoActiveStoreSubscription(userId)

  if (!user.stripeSubscriptionId) {
    throw createError({
      statusCode: 400,
      message: 'No active subscription found to change. Please use checkout instead.'
    })
  }

  let subscription

  // A subscription that Stripe does not know cannot be changed, so the frontend starts a
  // checkout. A plan from the old account is kept until that is paid; one that is over is reset.
  try {
    subscription = await stripe.subscriptions.retrieve(user.stripeSubscriptionId)
  } catch (error: any) {
    if (!isUnknownToStripe(error)) throw error

    if (!(await keepOldStripePlan(stripe, userId))) {
      await prisma.user.update({
        where: { id: userId },
        data: stripeBillingResetData(isLifetimeSubscriber(user))
      })
    }

    return {
      status: 'checkout_required'
    }
  }

  const subscriptionItem = subscription.items.data[0]

  if (!subscriptionItem) {
    throw createError({
      statusCode: 500,
      message: 'Subscription has no items. Please contact support.'
    })
  }

  if (['canceled', 'incomplete_expired'].includes(subscription.status)) {
    return {
      status: 'checkout_required'
    }
  }

  // Stripe keeps the end date through a price change, so the new plan would end with the old one.
  // Clearing it here would charge again after a cancellation, so the athlete renews first.
  if (subscription.cancel_at_period_end || subscription.cancel_at) {
    return { status: 'renewal_required' }
  }

  const currentTier = await resolveSubscriptionTier(subscriptionItem, config, stripe)
  const targetItem = { price: { id: priceId } } as Stripe.SubscriptionItem
  const targetTier = await resolveSubscriptionTier(targetItem, config, stripe)
  const proration_behavior = prorationBehaviorForTiers(currentTier, targetTier)

  // 2. Update the subscription in Stripe
  // Upgrades (higher tier): `always_invoice` charges the difference now.
  // Downgrades and same-tier interval switches: `create_prorations` on next invoice.
  //
  // `pending_if_incomplete` keeps the old price until the invoice is paid. `default_incomplete`
  // would apply the new price at once and leave the subscription past due. Stripe accepts only
  // some parameters together with it, so check its reference before adding one here.
  const updatedSubscription = await stripe.subscriptions.update(user.stripeSubscriptionId, {
    items: [
      {
        id: subscriptionItem.id,
        price: priceId
      }
    ],
    proration_behavior,
    payment_behavior: 'pending_if_incomplete',
    expand: ['latest_invoice']
  })

  // 3. Only `pending_update` tells whether the change waits for a payment. The latest invoice can
  // be an older unpaid one, for example after a downgrade, which creates no invoice of its own.
  if (updatedSubscription.pending_update) {
    const invoice = updatedSubscription.latest_invoice
    const paymentUrl = typeof invoice === 'string' ? null : invoice?.hosted_invoice_url

    // Stripe's invoice page handles both a bank confirmation and another card.
    if (paymentUrl) {
      return {
        status: 'requires_action',
        paymentUrl,
        subscriptionId: updatedSubscription.id
      }
    }

    return {
      status: 'payment_failed',
      subscriptionId: updatedSubscription.id,
      message:
        'Your bank declined the charge for this plan change, so your current plan is unchanged. Update your payment method and try again.'
    }
  }

  // 4. The webhook remains the source of truth for tier changes; returning here
  // just lets the UI react immediately.
  return {
    status: 'success',
    subscriptionId: updatedSubscription.id
  }
})
