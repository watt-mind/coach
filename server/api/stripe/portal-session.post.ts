import { z } from 'zod/v3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import { ensureStripeCustomerForUser } from '../../utils/stripe-customer'
import { isLifetimeSubscriber } from '../../utils/lifetime-subscription'
import { isUnknownToStripe, OLD_STRIPE_ACCOUNT_CODE } from '../../utils/old-stripe-plan'
import { findKeptOldStripeRow } from '../../utils/provider-subscriptions'
import { requireStripeRedirectUrl } from '../../utils/stripe-redirect-url'

function unknownCustomerError() {
  return createError({
    statusCode: 409,
    message:
      'Billing profile not found in the current Stripe account. Please choose a plan again to start a fresh checkout.'
  })
}

function lifetimeError() {
  return createError({
    statusCode: 409,
    message: 'Lifetime access is managed by Coach Watts, not the Stripe billing portal.'
  })
}

/** Whether a lifetime subscriber also pays for a Stripe plan, which only the portal can end. */
async function hasStripePlan(userId: string) {
  const row = await prisma.providerSubscription.findFirst({
    where: {
      userId,
      provider: 'STRIPE',
      externalId: { startsWith: 'sub_' },
      status: { not: 'EXPIRED' }
    },
    select: { id: true }
  })
  return Boolean(row)
}

function oldAccountError() {
  return createError({
    statusCode: 409,
    message:
      'Your plan comes from our earlier billing system and stays active, so there is nothing to manage here.',
    data: { code: OLD_STRIPE_ACCOUNT_CODE }
  })
}

const portalSessionSchema = z.object({
  returnUrl: z.string().optional()
})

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
      message: 'Billing portal access is not available while acting as an athlete'
    })
  }
  const userId = session.user.id

  // Validate request body
  const body = await readBody(event)
  const { returnUrl } = portalSessionSchema.parse(body)

  // Get user with Stripe customer ID
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      stripeCustomerId: true,
      stripeSubscriptionId: true,
      subscriptionStatus: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  const isLifetime = isLifetimeSubscriber(user)
  const lifetimeCustomerId =
    isLifetime && (user.stripeSubscriptionId || (await hasStripePlan(userId)))
      ? user.stripeCustomerId
      : null
  if (isLifetime && !lifetimeCustomerId) throw lifetimeError()

  let customerId: string
  let source: string

  try {
    ;({ customerId, source } = lifetimeCustomerId
      ? { customerId: lifetimeCustomerId, source: 'existing' }
      : await ensureStripeCustomerForUser(user, { createIfMissing: false }))
  } catch (error: any) {
    if (error?.data?.oldStripePlan === 'kept') throw oldAccountError()
    if (error?.data?.oldStripePlan) throw unknownCustomerError()
    if (error?.statusCode === 404) {
      throw createError({
        statusCode: 400,
        message: 'No Stripe customer found. Please subscribe first.'
      })
    }

    throw error
  }

  // Opening a checkout links a new customer, which has nothing to manage until that is paid.
  if (source === 'existing' && (await findKeptOldStripeRow(userId))) throw oldAccountError()

  let config: any
  try {
    config = useRuntimeConfig()
  } catch {
    config = {}
  }
  const baseUrl = config?.public?.siteUrl || 'http://localhost:3099'
  const return_url = requireStripeRedirectUrl(returnUrl, baseUrl, '/settings/billing')

  let portalSession
  try {
    portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url
    })
  } catch (error: any) {
    if (!isUnknownToStripe(error)) throw error
    if (isLifetime) throw lifetimeError()
    // The customer was found just above. The next visit decides what its absence means.
    throw unknownCustomerError()
  }

  return {
    url: portalSession.url
  }
})
