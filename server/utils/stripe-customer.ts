import { createError } from 'h3'
import { prisma } from './db'
import { stripe } from './stripe'
import { isLifetimeSubscriber, stripeBillingResetData } from './lifetime-subscription'
import {
  getActiveStoreSubscriptions,
  recomputeCanonicalSubscription
} from './provider-subscriptions'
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

function isRecoverableStripeCustomerError(error: any) {
  return error?.type === 'StripeInvalidRequestError' || error?.code === 'resource_missing'
}

/** False when Stripe does not know the customer, or only reports that it was deleted. */
async function stripeCustomerExists(customerId: string) {
  try {
    const customer = await stripe.customers.retrieve(customerId)
    return !customer.deleted
  } catch (error: any) {
    if (!isRecoverableStripeCustomerError(error)) {
      throw error
    }
    return false
  }
}

async function listCandidateCustomersByEmail(email: string) {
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

        const hasRecoverableSubscription = subscriptions.data.some((subscription) =>
          ['active', 'trialing', 'past_due', 'incomplete', 'unpaid'].includes(subscription.status)
        )

        return {
          customer,
          hasRecoverableSubscription
        }
      })
  )

  scoredCustomers.sort((left, right) => {
    if (left.hasRecoverableSubscription !== right.hasRecoverableSubscription) {
      return left.hasRecoverableSubscription ? -1 : 1
    }

    return right.customer.created - left.customer.created
  })

  return scoredCustomers.map((entry) => entry.customer)
}

export async function ensureStripeCustomerForUser(
  user: BillingUser,
  options: EnsureStripeCustomerOptions = {}
): Promise<EnsureStripeCustomerResult> {
  const { createIfMissing = true } = options
  let customerId = user.stripeCustomerId ?? null

  if (customerId) {
    if (await stripeCustomerExists(customerId)) {
      return {
        customerId,
        source: 'existing'
      }
    }

    const existingUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { subscriptionStatus: true }
    })
    // A plan from an app store does not end with the Stripe customer.
    const hasStorePlan = (await getActiveStoreSubscriptions(user.id)).length > 0

    // Stripe ends a deleted customer's plans. Its event may be late or lost, and is ignored once
    // the customer is unlinked, so end the stored ones first.
    await prisma.providerSubscription.updateMany({
      where: { userId: user.id, provider: 'STRIPE', status: { notIn: ['EXPIRED', 'REVOKED'] } },
      data: {
        status: 'EXPIRED',
        rawStatus: 'ENDED_IN_STRIPE',
        entitlementEnd: null,
        autoRenew: false,
        lastEventAt: stripeSyncTime()
      }
    })
    await prisma.user.update({
      where: { id: user.id },
      data: stripeBillingResetData(
        hasStorePlan || isLifetimeSubscriber(existingUser ?? { subscriptionStatus: 'NONE' })
      )
    })
    if (hasStorePlan) await recomputeCanonicalSubscription(user.id)
  }

  const existingCustomer = (await listCandidateCustomersByEmail(user.email))[0]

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
      message: 'No Stripe customer found for this user'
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
