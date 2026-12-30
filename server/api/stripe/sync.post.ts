import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import type { SubscriptionTier } from '@prisma/client'
import type Stripe from 'stripe'
import { resolveSubscriptionTier } from '../../utils/subscription-tier'
import { isStripeReadError, readStripePlans } from '../../utils/stripe-plan-tier'
import { ensureStripeCustomerForUser } from '../../utils/stripe-customer'
import { keepOldStripePlan } from '../../utils/old-stripe-plan'
import { trackStripeInRevenueCat } from '../../utils/revenuecat'
import { sendSubscriptionStartedEmail } from '../../utils/subscription-started-email'
import { applyRefundHold, readPaidStripeSubscriptions } from '../../utils/stripe-refunds'
import {
  endedStripeSubscriptionIds,
  endStripeSubscriptions,
  findCurrentStripeSubscription,
  recordStripeSubscription,
  stripeSyncTime,
  toStripeProviderState
} from '../../utils/stripe-subscription-sync'
import { isProviderSubscriptionEntitled } from '../../../shared/provider-subscriptions'

async function clearPendingChange(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { pendingSubscriptionTier: null, pendingSubscriptionPeriodEnd: null }
  })
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  const config = useRuntimeConfig()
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
    select: {
      id: true,
      email: true,
      name: true,
      stripeCustomerId: true,
      stripeSubscriptionId: true,
      subscriptionStatus: true,
      subscriptionStartedAt: true
    }
  })

  // Skip sync for contributors (Manual Override)
  if (user?.subscriptionStatus === 'CONTRIBUTOR') {
    return { status: 'skipped_contributor' }
  }

  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  let syncedAt = stripeSyncTime()
  let customerId: string
  let source: 'existing' | 'reattached' | 'created'

  try {
    ;({ customerId, source } = await ensureStripeCustomerForUser(user, { createIfMissing: false }))
  } catch (error: any) {
    if (error?.statusCode === 404) {
      if (error.data?.oldStripePlan) return { status: 'plan_kept' }
      // A stored customer that no longer exists has just had its billing fields reset to FREE.
      if (user.stripeCustomerId) {
        await recordStripeSubscription(user.id, null, syncedAt)
        await clearPendingChange(user.id)
      }
      return { status: 'no_customer_id' }
    }

    throw error
  }

  // Replacing a deleted customer ends its stored plans, so what is read next must count as newer.
  syncedAt = stripeSyncTime()

  // Fetch subscriptions from Stripe
  const subscriptions = await stripe.subscriptions.list({
    customer: customerId,
    status: 'all',
    expand: ['data.items.data.price'],
    limit: 20
  })

  const { plans, hasUnknownLive } = await readStripePlans(stripe, subscriptions.data, config)
  const current = findCurrentStripeSubscription(plans.map((plan) => plan.subscription))
  const knownIds = subscriptions.data.map((item) => item.id)

  if (!current) {
    // It may be a plan whose product is not configured, so only what Stripe ended ends here.
    if (hasUnknownLive) {
      const endedIds = endedStripeSubscriptionIds(subscriptions.data)
      if (endedIds.length > 0) await keepOldStripePlan(stripe, user.id, { knownIds })
      if (await endStripeSubscriptions(user.id, endedIds, syncedAt)) {
        await clearPendingChange(user.id)
      }
      return { status: 'unknown_product' }
    }
    if (await keepOldStripePlan(stripe, user.id, { knownIds })) return { status: 'plan_kept' }
    await recordStripeSubscription(user.id, null, syncedAt, knownIds)
    await clearPendingChange(user.id)
    return { status: source === 'reattached' ? 'reattached_but_empty' : 'synced_empty' }
  }

  // Pending change: only an active schedule of this subscription still runs its next phase.
  const schedules = await stripe.subscriptionSchedules.list({ customer: customerId, limit: 100 })
  const schedule = schedules.data.find(
    ({ status, subscription }) =>
      status === 'active' &&
      (typeof subscription === 'string' ? subscription : subscription?.id) === current.id
  )
  const nextPhase = schedule?.phases.find((p) => p.start_date > Date.now() / 1000)
  const nextItem = nextPhase?.items?.[0]

  let pendingTier: SubscriptionTier | null = null
  let pendingDate: Date | null = null
  if (nextPhase && nextItem) {
    const dummyItem = { price: { id: nextItem.price } } as Stripe.SubscriptionItem
    try {
      pendingTier = await resolveSubscriptionTier(dummyItem, config, stripe)
      pendingDate = new Date(nextPhase.start_date * 1000)
    } catch (error: any) {
      if (isStripeReadError(error)) throw error
      console.error(`Scheduled change of subscription ${current.id} not shown: ${error.message}`)
    }
  }

  const { tier } = plans.find((plan) => plan.subscription.id === current.id)!
  const { state, paymentSettled } = await applyRefundHold(
    stripe,
    toStripeProviderState(current, tier)
  )
  const others = await readPaidStripeSubscriptions(stripe, subscriptions.data, current.id, config)
  if (others.length === 0 && !isProviderSubscriptionEntitled(state)) {
    await keepOldStripePlan(stripe, user.id, { knownIds })
  }
  await recordStripeSubscription(
    user.id,
    state,
    syncedAt,
    endedStripeSubscriptionIds(subscriptions.data),
    paymentSettled,
    others
  )

  const setStartedAt = !user.subscriptionStartedAt && isProviderSubscriptionEntitled(state)
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      pendingSubscriptionTier: pendingTier,
      pendingSubscriptionPeriodEnd: pendingDate,
      ...(setStartedAt ? { subscriptionStartedAt: new Date(current.created * 1000) } : {})
    },
    select: { subscriptionTier: true, subscriptionStatus: true }
  })

  if (setStartedAt && tier !== 'FREE' && state.status === 'ACTIVE') {
    await sendSubscriptionStartedEmail(user, tier, current.id)
  }

  // The webhook for a new subscription is skipped as stale when this sync ran first.
  if (user.stripeSubscriptionId !== current.id) {
    await trackStripeInRevenueCat(user.id, current.id)
  }

  return {
    status: source === 'reattached' ? 'reattached_and_synced' : 'synced',
    tier: updated.subscriptionTier,
    subscriptionStatus: updated.subscriptionStatus
  }
})
