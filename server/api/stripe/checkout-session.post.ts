import type { Prisma } from '@prisma/client'
import type Stripe from 'stripe'
import { z } from 'zod/v3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import { ensureStripeCustomerForUser } from '../../utils/stripe-customer'
import { assertNoActiveStoreSubscription } from '../../utils/provider-subscriptions'
import { requireStripeRedirectUrl } from '../../utils/stripe-redirect-url'
import { assertPublishedStripePrice } from '../../utils/stripe-price-catalog'
import { resolveStripePlanTier, type StripeTierConfig } from '../../utils/stripe-plan-tier'
import { getPriceProductId } from '../../utils/subscription-tier'
import { isLifetimeSubscriber } from '../../utils/lifetime-subscription'

const checkoutSessionSchema = z.object({
  priceId: z.string(),
  successUrl: z.string().optional(),
  cancelUrl: z.string().optional()
})

const LOCK_TIMEOUT_MS = 30_000

/** For Stripe calls made under the lock, which keeps a database connection busy. */
const STRIPE_OPTIONS = { timeout: 10_000, maxNetworkRetries: 1 }

/**
 * A checkout takes up to two of this process's database connections (10 by default), also while it
 * waits for Stripe. The limit leaves the rest to other requests when Stripe is slow.
 */
const MAX_CHECKOUTS_PER_PROCESS = 3
let runningCheckouts = 0

function checkoutBusyError() {
  return createError({
    statusCode: 409,
    message: 'A checkout is already being opened for your account. Please try again in a minute.',
    data: { code: 'CHECKOUT_IN_PROGRESS' }
  })
}

function tooManyCheckoutsError() {
  return createError({
    statusCode: 503,
    message: 'Checkout is busy right now. Please try again in a minute.',
    data: { code: 'CHECKOUT_BUSY' }
  })
}

function existingSubscriptionError() {
  return createError({
    statusCode: 409,
    message:
      'You already have a subscription. To change it or update your payment method, open the billing portal in Settings > Billing.',
    data: { code: 'STRIPE_SUBSCRIPTION_EXISTS' }
  })
}

/**
 * Open one checkout per user at a time, across all server processes. A second request is refused
 * instead of queued, so that waiting requests cannot use up the database connections. `assertHeld`
 * throws once the transaction, and with it the lock, has timed out.
 */
async function withCheckoutLock<T>(
  userId: string,
  run: (tx: Prisma.TransactionClient, assertHeld: () => Promise<unknown>) => Promise<T>
) {
  if (runningCheckouts >= MAX_CHECKOUTS_PER_PROCESS) throw tooManyCheckoutsError()
  runningCheckouts++
  try {
    return await prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${`stripe-checkout:${userId}`}, 0)) AS "locked"`
        if (!lock?.locked) throw checkoutBusyError()
        return await run(tx, () => tx.$queryRaw`SELECT 1`)
      },
      { maxWait: 5_000, timeout: LOCK_TIMEOUT_MS }
    )
  } finally {
    runningCheckouts--
  }
}

function hasEnded(subscription: Stripe.Subscription) {
  return ['canceled', 'incomplete_expired'].includes(subscription.status)
}

/** The Stripe account is shared: a plan of another application must not block a purchase here. */
async function isOtherProduct(subscription: Stripe.Subscription, config: StripeTierConfig) {
  const price = subscription.items?.data[0]?.price
  if (!price || !getPriceProductId(price.product)) return false
  return (await resolveStripePlanTier(stripe, subscription, config)) === null
}

/** Whether Stripe has a subscription for this user that has not ended, whatever is stored here. */
async function hasStripeSubscription(
  customerId: string,
  knownIds: (string | null | undefined)[],
  config: StripeTierConfig
) {
  // Without a status filter Stripe leaves out canceled subscriptions.
  const { data } = await stripe.subscriptions.list(
    { customer: customerId, limit: 100 },
    STRIPE_OPTIONS
  )
  for (const subscription of data) {
    if (hasEnded(subscription)) continue
    if (knownIds.includes(subscription.id)) return true
    if (!(await isOtherProduct(subscription, config))) return true
  }

  // The stored subscription may belong to an earlier customer.
  const listedIds = data.map((subscription) => subscription.id)
  for (const id of new Set(knownIds)) {
    if (!id || listedIds.includes(id)) continue
    try {
      if (!hasEnded(await stripe.subscriptions.retrieve(id, {}, STRIPE_OPTIONS))) return true
    } catch (error: any) {
      if (error?.code !== 'resource_missing') throw error
    }
  }
  return false
}

async function expireCheckoutSession(sessionId: string) {
  try {
    await stripe.checkout.sessions.expire(sessionId, {}, STRIPE_OPTIONS)
  } catch (error) {
    // Only an open session can be expired; it may have been paid or have expired just now.
    const { status } = await stripe.checkout.sessions.retrieve(sessionId, {}, STRIPE_OPTIONS)
    if (status === 'complete') throw existingSubscriptionError()
    if (status !== 'expired') throw error
  }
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
  const { priceId, successUrl, cancelUrl } = checkoutSessionSchema.parse(body)

  let config: any
  try {
    config = useRuntimeConfig()
  } catch {
    config = {}
  }
  if (config?.public?.subscriptionsEnabled === false) {
    throw createError({
      statusCode: 503,
      message: 'Subscriptions are temporarily unavailable'
    })
  }
  assertPublishedStripePrice(priceId, config?.public ?? {})

  const baseUrl = config?.public?.siteUrl || 'http://localhost:3099'

  const success_url = requireStripeRedirectUrl(
    successUrl,
    baseUrl,
    '/settings/billing?success=true'
  )
  const cancel_url = requireStripeRedirectUrl(cancelUrl, baseUrl, '/settings/billing?canceled=true')

  // Never let web checkout stack on top of an App Store / Play subscription.
  await assertNoActiveStoreSubscription(userId)

  return await withCheckoutLock(userId, async (tx, assertHeld) => {
    // Get or create Stripe customer
    const user = await tx.user.findUnique({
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

    if (isLifetimeSubscriber(user)) {
      throw createError({
        statusCode: 409,
        message: 'You have lifetime access to Coach Watts, so there is nothing to subscribe to.',
        data: { code: 'LIFETIME_ACCESS' }
      })
    }

    const { customerId } = await ensureStripeCustomerForUser(user)
    await assertHeld()

    // Read before the subscriptions: a session that is paid in between shows up there.
    const { data: sessions } = await stripe.checkout.sessions.list(
      { customer: customerId, limit: 100 },
      STRIPE_OPTIONS
    )
    const ownSessions = sessions.filter(({ metadata }) => metadata?.userId === userId)
    const openSessions = ownSessions.filter(
      ({ mode, status }) => mode === 'subscription' && status === 'open'
    )
    const lastPurchase = ownSessions.find(
      ({ mode, status }) => mode === 'subscription' && status === 'complete'
    )?.subscription
    const lastPurchaseId = typeof lastPurchase === 'string' ? lastPurchase : lastPurchase?.id

    const knownIds = [user.stripeSubscriptionId, lastPurchaseId]
    if (await hasStripeSubscription(customerId, knownIds, config)) {
      await Promise.allSettled(openSessions.map(({ id }) => expireCheckoutSession(id)))
      throw existingSubscriptionError()
    }

    // At most one session stays open: the same purchase continues in it, another one replaces it.
    const reusable = openSessions.find(
      (item) =>
        item.url &&
        item.metadata?.priceId === priceId &&
        item.success_url === success_url &&
        item.cancel_url === cancel_url
    )
    for (const { id } of openSessions) {
      if (id !== reusable?.id) await expireCheckoutSession(id)
    }
    if (reusable) return { sessionId: reusable.id, url: reusable.url }

    await assertHeld()

    // Create Stripe checkout session
    try {
      const checkoutSession = await stripe.checkout.sessions.create(
        {
          customer: customerId,
          mode: 'subscription',
          line_items: [
            {
              price: priceId,
              quantity: 1
            }
          ],
          // Collect billing address so Stripe Tax can determine the correct local tax rate
          billing_address_collection: 'required',
          // Save the collected address back to the customer for renewal invoices
          customer_update: {
            address: 'auto',
            name: 'auto'
          },
          // Automatically calculate and collect local taxes (VAT, GST, etc.)
          automatic_tax: {
            enabled: true
          },
          success_url,
          cancel_url,
          metadata: {
            userId: user.id,
            priceId
          }
        },
        {
          ...STRIPE_OPTIONS,
          // Guards against a request that outlived its lock: two requests that saw the same last
          // session get the same new one, or an error when they differ. Stripe also replays
          // failures, so the key changes every minute to let a retry through.
          idempotencyKey: `checkout:${customerId}:${sessions[0]?.id ?? 'first'}:${Math.floor(Date.now() / 60_000)}`
        }
      )

      return {
        sessionId: checkoutSession.id,
        url: checkoutSession.url
      }
    } catch (error: any) {
      if (error?.type === 'StripeIdempotencyError' || error?.code === 'idempotency_key_in_use') {
        throw checkoutBusyError()
      }
      throw error
    }
  })
})
