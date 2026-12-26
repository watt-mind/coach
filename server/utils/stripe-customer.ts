import { createError } from 'h3'
import { prisma } from './db'
import { stripe } from './stripe'
import { isLifetimeSubscriber, stripeBillingResetData } from './lifetime-subscription'
import {
  findKeptOldStripeRow,
  getActiveStoreSubscriptions,
  recomputeCanonicalSubscription
} from './provider-subscriptions'
import { keepOldStripePlan, type OldStripePlanResult, readStripeCustomer } from './old-stripe-plan'
import { resolveStripePlanTier } from './stripe-plan-tier'
import { stripeSyncTime } from './stripe-subscription-sync'

type BillingUser = {
  id: string
  email: string
  name?: string | null
  stripeCustomerId?: string | null
}

type EnsureStripeCustomerResult = {
  customerId: string
  source: 'existing' | 'reattached' | 'created'
}

type EnsureStripeCustomerOptions = {
  createIfMissing?: boolean
}

async function isExistingUser(id: string) {
  return Boolean(await prisma.user.findUnique({ where: { id }, select: { id: true } }))
}

/**
 * Customers that can be linked to the user, best first. The Stripe account is shared with other
 * applications, so a customer counts only with one of our plans, our user id, or nothing at all
 * that says whose it is.
 */
async function listCandidateCustomersByEmail(email: string, userId: string) {
  const config = useRuntimeConfig()
  const customers = await stripe.customers.list({
    email,
    limit: 10
  })

  const scoredCustomers = await Promise.all(
    customers.data
      .filter((customer) => !customer.deleted)
      .map(async (customer) => {
        const subscriptions = await stripe.subscriptions.list({
          customer: customer.id,
          status: 'all',
          limit: 20
        })

        const plans: typeof subscriptions.data = []
        for (const subscription of subscriptions.data) {
          if (await resolveStripePlanTier(stripe, subscription, config)) plans.push(subscription)
        }

        const metadata = customer.metadata ?? {}
        const hasRecoverableSubscription = plans.some((subscription) =>
          ['active', 'trialing', 'past_due', 'incomplete', 'unpaid'].includes(subscription.status)
        )
        const otherUserId =
          metadata.userId && metadata.userId !== userId ? metadata.userId : undefined
        // What a deleted account left behind stays with it, unless it is still being charged:
        // then the plan has to come back to the person who pays for it.
        const belongsToOtherAccount =
          otherUserId && (await isExistingUser(otherUserId))
            ? true
            : Boolean(otherUserId || metadata.coachWattsDeletedUserId) &&
              !hasRecoverableSubscription
        const isBlank = subscriptions.data.length === 0 && Object.keys(metadata).length === 0
        return {
          customer,
          hasRecoverableSubscription,
          isOurs:
            !belongsToOtherAccount && (plans.length > 0 || metadata.userId === userId || isBlank)
        }
      })
  )

  const ownCustomers = scoredCustomers.filter((entry) => entry.isOurs)
  ownCustomers.sort((left, right) => {
    if (left.hasRecoverableSubscription !== right.hasRecoverableSubscription) {
      return left.hasRecoverableSubscription ? -1 : 1
    }

    return right.customer.created - left.customer.created
  })

  return ownCustomers
}

/** End what a customer that is gone paid for, and unlink it. True when a kept plan remains. */
async function endPlansOfCustomer(userId: string) {
  const [user, keptRow] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { subscriptionStatus: true } }),
    // Linked to a later customer, a plan kept from the old Stripe account was not paid by it.
    findKeptOldStripeRow(userId)
  ])
  // Neither does a plan from an app store end with the Stripe customer.
  const hasOtherPlan = Boolean(keptRow) || (await getActiveStoreSubscriptions(userId)).length > 0

  // Stripe ends a deleted customer's plans. Its event may be late or lost, and is ignored once
  // the customer is unlinked, so end the stored ones first.
  await prisma.providerSubscription.updateMany({
    where: {
      userId,
      provider: 'STRIPE',
      status: { notIn: ['EXPIRED', 'REVOKED'] },
      externalId: { notIn: keptRow ? [keptRow.externalId] : [] }
    },
    data: {
      status: 'EXPIRED',
      rawStatus: 'ENDED_IN_STRIPE',
      entitlementEnd: null,
      autoRenew: false,
      lastEventAt: stripeSyncTime()
    }
  })
  await prisma.user.update({
    where: { id: userId },
    data: {
      ...stripeBillingResetData(
        hasOtherPlan || isLifetimeSubscriber(user ?? { subscriptionStatus: 'NONE' })
      ),
      ...(keptRow ? { stripeSubscriptionId: keptRow.externalId } : {})
    }
  })
  if (hasOtherPlan) await recomputeCanonicalSubscription(userId)
  return Boolean(keptRow)
}

export async function ensureStripeCustomerForUser(
  user: BillingUser,
  options: EnsureStripeCustomerOptions = {}
): Promise<EnsureStripeCustomerResult> {
  const { createIfMissing = true } = options
  let customerId = user.stripeCustomerId ?? null
  const stored = customerId ? await readStripeCustomer(stripe, customerId) : 'unknown'

  if (customerId && stored === 'known') {
    return {
      customerId,
      source: 'existing'
    }
  }

  // A plan that Stripe has no record of comes from the old account and stays as it is stored.
  // One kept earlier is checked again when its customer was deleted: it may have been marked
  // while a wrong Stripe key was in use.
  let oldPlan: OldStripePlanResult | null =
    stored === 'unknown' || (await findKeptOldStripeRow(user.id))
      ? await keepOldStripePlan(stripe, user.id)
      : null
  if (stored === 'deleted' && oldPlan?.plan !== 'live') oldPlan = null

  if (oldPlan?.plan === 'live') {
    const { customer } = oldPlan.subscription
    const ownerId = typeof customer === 'string' ? customer : customer.id
    const owner = await prisma.user.findUnique({
      where: { stripeCustomerId: ownerId },
      select: { id: true }
    })
    if (!owner || owner.id === user.id) {
      await prisma.user.update({
        where: { id: user.id },
        data: { stripeCustomerId: ownerId }
      })
      return {
        customerId: ownerId,
        source: 'reattached'
      }
    }
  }

  if (customerId && !oldPlan && (await endPlansOfCustomer(user.id))) oldPlan = { plan: 'kept' }

  // Next to a kept plan, a customer without a subscription has nothing to show or to sync.
  const candidates = (await listCandidateCustomersByEmail(user.email, user.id)).filter(
    (entry) => createIfMissing || !oldPlan || entry.hasRecoverableSubscription
  )
  let existingCustomer: (typeof candidates)[number]['customer'] | undefined
  for (const entry of candidates) {
    const owner = await prisma.user.findUnique({
      where: { stripeCustomerId: entry.customer.id },
      select: { id: true }
    })
    if (!owner || owner.id === user.id) {
      existingCustomer = entry.customer
      break
    }
  }

  if (existingCustomer) {
    customerId = existingCustomer.id

    await prisma.user.update({
      where: { id: user.id },
      data: { stripeCustomerId: customerId }
    })

    try {
      await stripe.customers.update(customerId, {
        email: user.email,
        name: user.name || undefined,
        metadata: {
          ...(existingCustomer.metadata || {}),
          userId: user.id
        }
      })
    } catch (error) {
      console.warn('Failed to update Stripe customer metadata during reattach', {
        userId: user.id,
        customerId,
        error
      })
    }

    return {
      customerId,
      source: 'reattached'
    }
  }

  if (!createIfMissing) {
    throw createError({
      statusCode: 404,
      message: 'No Stripe customer found for this user',
      data: oldPlan ? { oldStripePlan: oldPlan.plan } : undefined
    })
  }

  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name || undefined,
    metadata: {
      userId: user.id
    }
  })

  customerId = customer.id

  await prisma.user.update({
    where: { id: user.id },
    data: { stripeCustomerId: customerId }
  })

  return {
    customerId,
    source: 'created'
  }
}
