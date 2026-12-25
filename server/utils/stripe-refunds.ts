import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'
import { prisma } from './db'
import {
  hasOtherPaidStripeSubscription,
  stripeSyncTime,
  toStripeProviderState,
  type StripeProviderState
} from './stripe-subscription-sync'
import { STRIPE_REFUNDED_STATUS, upsertProviderSubscription } from './provider-subscriptions'
import { resolveStripePlanTier, type StripeTierConfig } from './stripe-plan-tier'
import { isProviderSubscriptionEntitled } from '../../shared/provider-subscriptions'

/** Invoice payments need Basil or later; the subscription CLI's client is older. */
const API_VERSION = { apiVersion: '2025-12-15.clover' }

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : value?.id

async function isFullyRefunded(client: Stripe, invoiceId: string) {
  const { data: payments } = await client.invoicePayments.list(
    {
      invoice: invoiceId,
      status: 'paid',
      limit: 100,
      expand: ['data.payment.charge', 'data.payment.payment_intent.latest_charge']
    },
    API_VERSION
  )
  return (
    payments.length > 0 &&
    payments.every(({ payment }) => {
      const intent = payment.payment_intent
      const charge = typeof intent === 'object' ? intent.latest_charge : payment.charge
      return typeof charge === 'object' && charge?.refunded === true
    })
  )
}

/**
 * What the paid invoices for the time we are in say about a subscription:
 * `refunded` when all money for it went back, `settled` when something still pays for it,
 * `unsettled` when no paid invoice covers it.
 */
async function getCurrentPaymentState(client: Stripe, subscriptionId: string) {
  const now = Date.now() / 1000
  const { data: invoices } = await client.invoices.list(
    { subscription: subscriptionId, status: 'paid', limit: 100 },
    API_VERSION
  )
  const covering = invoices.filter((invoice) =>
    invoice.lines.data.some(({ period }) => period.start <= now && now < period.end)
  )
  if (covering.length === 0) return 'unsettled'

  let refunded = false
  for (const invoice of covering) {
    if (invoice.amount_paid <= 0) continue
    if (!(await isFullyRefunded(client, invoice.id!))) return 'settled'
    refunded = true
  }
  return refunded ? 'refunded' : 'settled'
}

/**
 * A subscription whose payment was refunded stays without access until Stripe shows a paid
 * invoice again, whatever its own status says. Pass `paymentSettled` on when storing the state.
 */
export async function applyRefundHold(
  client: Stripe,
  state: StripeProviderState
): Promise<{ state: StripeProviderState; paymentSettled: boolean }> {
  const row = await prisma.providerSubscription.findUnique({
    where: { provider_externalId: { provider: 'STRIPE', externalId: state.externalId } },
    select: { rawStatus: true }
  })
  if (row?.rawStatus !== STRIPE_REFUNDED_STATUS) return { state, paymentSettled: false }
  if ((await getCurrentPaymentState(client, state.externalId)) === 'settled') {
    return { state, paymentSettled: true }
  }
  return {
    state: { ...state, status: 'REVOKED', rawStatus: STRIPE_REFUNDED_STATUS },
    paymentSettled: false
  }
}

export type StripeSubscriptionReading = { state: StripeProviderState; paymentSettled: boolean }

/** What to store for each subscription that Stripe still shows as paid, except `exceptId`. */
export async function readPaidStripeSubscriptions(
  client: Stripe,
  subscriptions: Stripe.Subscription[],
  exceptId: string,
  config: StripeTierConfig
): Promise<StripeSubscriptionReading[]> {
  const readings: StripeSubscriptionReading[] = []
  for (const subscription of subscriptions) {
    if (subscription.id === exceptId) continue
    if (!['active', 'trialing', 'past_due'].includes(subscription.status)) continue

    // Throws when Stripe could not be read: the caller must try again instead of ending access.
    const tier = await resolveStripePlanTier(client, subscription, config)
    if (!tier) continue
    const reading = await applyRefundHold(client, toStripeProviderState(subscription, tier))
    if (isProviderSubscriptionEntitled(reading.state)) readings.push(reading)
  }
  return readings
}

/**
 * Whether the user still pays for a Stripe subscription other than `externalId`. When no stored
 * row says so, Stripe is asked, and what it shows as paid is stored.
 */
export async function keepOtherPaidStripeSubscription(
  client: Stripe,
  userId: string,
  customerId: string,
  externalId: string,
  config: StripeTierConfig
) {
  if (await hasOtherPaidStripeSubscription(userId, externalId)) return true

  const readAt = stripeSyncTime()
  const { data: subscriptions } = await client.subscriptions
    .list({ customer: customerId, limit: 100 })
    .catch((error) => {
      // Deleting a customer in Stripe ends all of its subscriptions.
      if (error?.code === 'resource_missing') return { data: [] }
      throw error
    })
  const paid = await readPaidStripeSubscriptions(client, subscriptions, externalId, config)
  for (const { state, paymentSettled } of paid) {
    await upsertProviderSubscription(
      { userId, ...state, lastEventAt: readAt },
      { supersede: false, paymentSettled }
    )
  }
  return paid.length > 0 && hasOtherPaidStripeSubscription(userId, externalId)
}

async function endRefundedSubscription(
  client: Stripe,
  userId: string,
  subscriptionId: string,
  config: StripeTierConfig
) {
  const [row, user] = await Promise.all([
    prisma.providerSubscription.findUnique({
      where: { provider_externalId: { provider: 'STRIPE', externalId: subscriptionId } },
      select: { userId: true, tier: true }
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { stripeSubscriptionId: true, subscriptionTier: true }
    })
  ])
  if (!user) return

  let tier: SubscriptionTier | null
  if (row) tier = row.userId === userId ? row.tier : null
  else if (user.stripeSubscriptionId === subscriptionId) tier = user.subscriptionTier
  else {
    // The refund can arrive before the event that would record the subscription. The row stored
    // here then keeps that event from giving access.
    tier = await resolveStripePlanTier(
      client,
      await client.subscriptions.retrieve(subscriptionId),
      config
    )
  }
  if (!tier) {
    console.log('Ignoring a refund of a subscription that is not a Coach Watts plan')
    return
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    // The decision is as recent as this read, not as the refund event.
    const readAt = stripeSyncTime()
    const subscription = await client.subscriptions.retrieve(subscriptionId)
    // Its deletion event ends access.
    if (['canceled', 'incomplete_expired'].includes(subscription.status)) return
    if ((await getCurrentPaymentState(client, subscriptionId)) !== 'refunded') return

    const hasOtherPaid = await keepOtherPaidStripeSubscription(
      client,
      userId,
      idOf(subscription.customer)!,
      subscriptionId,
      config
    )
    const { stale } = await upsertProviderSubscription(
      {
        userId,
        ...toStripeProviderState(subscription, tier),
        status: 'REVOKED',
        rawStatus: STRIPE_REFUNDED_STATUS,
        lastEventAt: readAt
      },
      { supersede: !hasOtherPaid }
    )
    if (!stale) return
  }
  throw new Error('Subscription kept changing while its refund was applied')
}

/** End the plan a fully refunded charge paid for, unless another payment still covers it. */
export async function applyChargeRefund(
  client: Stripe,
  userId: string,
  charge: Stripe.Charge,
  config: StripeTierConfig
) {
  const paymentIntent = idOf(charge.payment_intent)
  if (!charge.refunded || !paymentIntent) return

  const { data: payments } = await client.invoicePayments.list(
    {
      payment: { type: 'payment_intent', payment_intent: paymentIntent },
      status: 'paid',
      limit: 100,
      expand: ['data.invoice']
    },
    API_VERSION
  )
  const subscriptionIds = new Set<string>()
  for (const { invoice } of payments) {
    if (typeof invoice === 'string' || !('parent' in invoice)) continue
    const id = idOf(invoice.parent?.subscription_details?.subscription)
    if (id) subscriptionIds.add(id)
  }
  for (const id of subscriptionIds) await endRefundedSubscription(client, userId, id, config)
}
