import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'
import { isProviderSubscriptionEntitled } from '../../../shared/provider-subscriptions'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import { auditLogRepository } from '../../utils/repositories/auditLogRepository'
import { dispatchTask } from '../../utils/task-dispatcher'
import { resolveStripePlanTier } from '../../utils/stripe-plan-tier'
import { getPriceProductId } from '../../utils/subscription-tier'
import {
  releaseStripeSubscriptionId,
  STRIPE_REFUNDED_STATUS,
  upsertProviderSubscription
} from '../../utils/provider-subscriptions'
import { resolveEffectiveTierForUser } from '../../utils/quotas/engine'
import { isUnknownToStripe, keepOldStripePlan } from '../../utils/old-stripe-plan'
import { trackStripeInRevenueCat } from '../../utils/revenuecat'
import { getSubscriptionEntitlementEnd } from '../../utils/stripe-subscription-period'
import {
  applyChargeRefund,
  applyRefundHold,
  keepOtherPaidStripeSubscription
} from '../../utils/stripe-refunds'
import {
  hasOtherPaidStripeSubscription,
  stripeSyncTime,
  toStripeProviderState
} from '../../utils/stripe-subscription-sync'

async function hasOtherPaidPlan(
  user: { id: string; subscriptionStatus: string },
  customerId: string,
  subscriptionId: string
) {
  // Lifetime access does not depend on Stripe, and E2E runs have no Stripe account to ask.
  if (user.subscriptionStatus === 'CONTRIBUTOR' || process.env.E2E_MODE === 'true') {
    return hasOtherPaidStripeSubscription(user.id, subscriptionId)
  }
  const hasOtherPaid = await keepOtherPaidStripeSubscription(
    stripe,
    user.id,
    customerId,
    subscriptionId,
    useRuntimeConfig()
  )
  return (
    hasOtherPaid ||
    Boolean(await keepOldStripePlan(stripe, user.id, { knownIds: [subscriptionId] }))
  )
}

/**
 * Handle subscription created or updated. `isCurrent`: it was read from Stripe just now, and is
 * not the possibly older copy inside an event.
 */
async function handleSubscriptionChange(
  subscription: Stripe.Subscription,
  eventAt: Date,
  isCurrent = false
): Promise<void> {
  if (isCurrent && subscription.status === 'canceled') {
    return handleSubscriptionDeleted(subscription, eventAt)
  }
  const config = useRuntimeConfig()
  // A late event can predate a renewal; storing its ended period would remove paid access.
  const accessEnd = getSubscriptionEntitlementEnd(subscription)
  const isOutdated =
    ['active', 'trialing'].includes(subscription.status) && accessEnd && accessEnd <= new Date()
  if (isOutdated && !isCurrent) {
    const latest = await stripe.subscriptions.retrieve(subscription.id)
    return handleSubscriptionChange(latest, eventAt, true)
  }
  const customerId = subscription.customer as string
  const subscriptionId = subscription.id

  const firstItem = subscription.items.data[0]
  if (!firstItem?.price?.id) {
    console.error('No Stripe price found in subscription')
    return
  }
  const tier = await resolveStripePlanTier(stripe, subscription, config)
  if (!tier) {
    // Usually a plan of another application. Stored plans stay, and failing the event would make
    // Stripe repeat it for days. If it is ours, a sync applies it once the product is configured.
    const productId = getPriceProductId(firstItem.price.product)
    console.error(
      `Stripe subscription ${subscriptionId} has the unknown product '${productId}', so no plan was changed. If it is a Coach Watts plan, configure the product and run the subscription sync`
    )
    const users = await prisma.user.findMany({ where: { stripeCustomerId: customerId } })
    for (const user of users) {
      await auditLogRepository.log({
        userId: user.id,
        action: 'STRIPE_PRODUCT_MAPPING_FAILED',
        resourceType: 'SUBSCRIPTION',
        resourceId: subscriptionId,
        metadata: { productId, priceId: firstItem.price.id }
      })
    }
    return
  }

  const { state, paymentSettled } = await applyRefundHold(
    stripe,
    toStripeProviderState(subscription, tier)
  )
  console.log(
    `Resolved tier '${tier}' for price '${firstItem.price.id}' product '${state.productId}'`
  )

  const startedAt = new Date(subscription.created * 1000)
  const matchingUsers = await prisma.user.findMany({ where: { stripeCustomerId: customerId } })

  for (const user of matchingUsers) {
    const hasOtherPaid =
      !isProviderSubscriptionEntitled(state) &&
      (await hasOtherPaidPlan(user, customerId, subscriptionId))

    const result = await upsertProviderSubscription(
      {
        userId: user.id,
        ...state,
        ...(hasOtherPaid ? { status: 'EXPIRED' as const } : {}),
        lastEventAt: eventAt
      },
      { supersede: !hasOtherPaid, paymentSettled, rejectTie: !isCurrent }
    )
    if (result.tied) {
      // Event times are whole seconds, so only Stripe knows which of the two came last.
      const latest = await stripe.subscriptions.retrieve(subscriptionId)
      return handleSubscriptionChange(latest, eventAt, true)
    }
    if (result.stale) {
      console.log(`Skipping stale Stripe subscription event for user ${user.id}`)
      continue
    }
    if (hasOtherPaid) {
      if (user.subscriptionStatus !== 'CONTRIBUTOR') {
        await releaseStripeSubscriptionId(user.id, subscriptionId)
      }
      console.log(`Keeping the other paid Stripe subscription of user ${user.id}`)
      continue
    }

    const shouldSetStartedAt =
      tier !== 'FREE' && state.status === 'ACTIVE' && !user.subscriptionStartedAt
    if (user.subscriptionStatus !== 'CONTRIBUTOR') {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          stripeSubscriptionId: subscriptionId,
          ...(shouldSetStartedAt ? { subscriptionStartedAt: startedAt } : {})
        }
      })
    } else if (shouldSetStartedAt) {
      await prisma.user.update({
        where: { id: user.id },
        data: { subscriptionStartedAt: startedAt }
      })
    }

    if (shouldSetStartedAt) {
      try {
        await dispatchTask('send-email', {
          userId: user.id,
          templateKey: 'SubscriptionStarted',
          eventKey: `SUBSCRIPTION_STARTED_${tier}`,
          idempotencyKey: `stripe-subscription-started:${subscriptionId}`,
          audience: 'TRANSACTIONAL',
          subject: `Welcome to Coach Watts ${tier}!`,
          props: {
            name: user.name || 'Athlete',
            tier,
            unsubscribeUrl: `${process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'}/profile/settings?tab=communication`
          }
        })
      } catch (error) {
        console.error('Failed to trigger subscription email', error)
      }
    }

    await trackStripeInRevenueCat(user.id, subscriptionId)
  }

  console.log(`Updated subscription for customer ${customerId}: ${tier} (${state.status})`)
}

/**
 * Handle subscription deleted (complete cancellation)
 */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription, eventAt: Date) {
  const customerId = subscription.customer as string
  const users = await prisma.user.findMany({ where: { stripeCustomerId: customerId } })
  const recorded = await prisma.providerSubscription.findUnique({
    where: { provider_externalId: { provider: 'STRIPE', externalId: subscription.id } },
    select: { tier: true }
  })
  const tier =
    recorded?.tier ?? (await resolveStripePlanTier(stripe, subscription, useRuntimeConfig()))
  if (!tier) {
    console.log(`Ignoring the end of subscription ${subscription.id}, which is not a plan of ours`)
    return
  }

  for (const user of users) {
    const hasOtherPaid = await hasOtherPaidPlan(user, customerId, subscription.id)

    const result = await upsertProviderSubscription(
      {
        userId: user.id,
        ...toStripeProviderState(subscription, tier),
        status: 'EXPIRED',
        entitlementEnd: eventAt,
        autoRenew: false,
        lastEventAt: eventAt
      },
      { supersede: !hasOtherPaid }
    )
    if (result.stale) {
      console.log(`Skipping stale Stripe deletion event for user ${user.id}`)
      continue
    }
    if (user.subscriptionStatus === 'CONTRIBUTOR') continue

    await releaseStripeSubscriptionId(user.id, subscription.id)

    if (hasOtherPaid) {
      console.log(`Keeping the other paid Stripe subscription of user ${user.id}`)
      continue
    }

    try {
      // A plan from an app store or a promotional grant can still give access, and the email says
      // that the account is on the free plan now.
      const tierAfter = await resolveEffectiveTierForUser(user.id)
      if (tierAfter !== 'FREE') continue

      await dispatchTask('send-email', {
        userId: user.id,
        templateKey: 'SubscriptionCanceled',
        eventKey: `SUBSCRIPTION_CANCELED_${user.id}`,
        idempotencyKey: `stripe-subscription-canceled:${subscription.id}`,
        audience: 'TRANSACTIONAL',
        subject: 'Your Coach Watts subscription has been canceled',
        props: {
          name: user.name || 'Athlete',
          tier
        }
      })
    } catch (emailErr) {
      console.error('Failed to trigger subscription canceled email', emailErr)
    }
  }

  console.log(`Subscription deleted for customer ${customerId}`)
}

/**
 * A payment can bring a refunded subscription back without changing the subscription itself.
 */
async function recheckRefundedSubscriptions(userId: string) {
  const refunded = await prisma.providerSubscription.findMany({
    where: { userId, provider: 'STRIPE', rawStatus: STRIPE_REFUNDED_STATUS }
  })
  for (const row of refunded) {
    // This read is newer than the stored state, also when the clocks differ a little.
    const readAt = new Date(Math.max(stripeSyncTime().getTime(), row.lastEventAt?.getTime() ?? 0))
    const subscription = await stripe.subscriptions.retrieve(row.externalId)
    if (subscription.status !== 'canceled') {
      await handleSubscriptionChange(subscription, readAt, true)
    }
  }
}

/**
 * Resolve the Coach Watts tier for a Stripe invoice, or null when the invoice belongs to
 * another application or a non-subscription charge on the shared Stripe account.
 */
async function resolveInvoiceCoachWattsTier(
  invoice: Stripe.Invoice,
  userId: string
): Promise<SubscriptionTier | null> {
  const subRef = invoice.parent?.subscription_details?.subscription ?? (invoice as any).subscription
  const subscriptionId = typeof subRef === 'string' ? subRef : subRef?.id
  if (!subscriptionId) return null

  const recorded = await prisma.providerSubscription.findUnique({
    where: { provider_externalId: { provider: 'STRIPE', externalId: subscriptionId } },
    select: { userId: true, tier: true }
  })
  if (recorded) return recorded.userId === userId ? recorded.tier : null

  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId)
    return resolveStripePlanTier(stripe, subscription, useRuntimeConfig())
  } catch (error) {
    if (isUnknownToStripe(error)) return null
    throw error
  }
}

/**
 * Handle checkout session completed (initial subscription)
 */
async function handleCheckoutCompleted(session: Stripe.Checkout.Session, eventAt: Date) {
  const customerId = session.customer as string
  const subscriptionId = session.subscription as string

  if (!subscriptionId) {
    console.error('No subscription ID in checkout session')
    return
  }

  // Retrieve the full subscription object
  const subscription = await stripe.subscriptions.retrieve(subscriptionId)
  await handleSubscriptionChange(subscription, eventAt, true)

  console.log(`Checkout completed for customer ${customerId}, subscription ${subscriptionId}`)
}

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const webhookSecret = config.stripeWebhookSecret

  if (!webhookSecret) {
    throw createError({
      statusCode: 500,
      message: 'STRIPE_WEBHOOK_SECRET is not configured'
    })
  }

  // Get the raw body as a Buffer (required for Stripe signature verification)
  const body = await readRawBody(event, false)
  if (!body) {
    throw createError({
      statusCode: 400,
      message: 'Missing request body'
    })
  }

  // Get the Stripe signature header
  const signature = getHeader(event, 'stripe-signature')
  if (!signature && process.env.E2E_MODE !== 'true') {
    throw createError({
      statusCode: 400,
      message: 'Missing stripe-signature header'
    })
  }

  let stripeEvent: Stripe.Event

  try {
    if (process.env.E2E_MODE === 'true' && (signature === 'e2e-signature' || !signature)) {
      stripeEvent = typeof body === 'string' ? JSON.parse(body) : JSON.parse(body.toString())
    } else {
      // Verify the webhook signature
      stripeEvent = stripe.webhooks.constructEvent(body, signature!, webhookSecret)
    }
  } catch (err: any) {
    console.error('Webhook signature verification failed:', err)
    if (err?.stack) console.error(err.stack)
    throw createError({
      statusCode: 400,
      message: 'Webhook verification failed'
    })
  }

  // Log the event for debugging
  console.log(`Received Stripe webhook: ${stripeEvent.type}`)
  const eventAt = new Date(stripeEvent.created * 1000)

  // Handle the event
  try {
    // 1. Only process events for a linked Coach Watts customer. This Stripe
    // account also sends events for products that belong to other applications.
    const customerId = (stripeEvent.data.object as any).customer as string
    let userId: string | undefined

    if (customerId) {
      const user = await prisma.user.findUnique({
        where: { stripeCustomerId: customerId },
        select: { id: true }
      })
      userId = user?.id
    }

    if (!userId) {
      console.log(`Ignoring Stripe webhook without a Coach Watts customer: ${stripeEvent.type}`)
      return { received: true }
    }

    // 2. Log to AuditLog
    await auditLogRepository.log({
      userId,
      action: `STRIPE_WEBHOOK_${stripeEvent.type.toUpperCase().replace(/\./g, '_')}`,
      resourceType: 'SUBSCRIPTION',
      resourceId: (stripeEvent.data.object as any).id,
      metadata: {
        stripeEventType: stripeEvent.type,
        stripeEventId: stripeEvent.id,
        stripeEventCreated: stripeEvent.created
      }
    })

    switch (stripeEvent.type) {
      case 'checkout.session.completed':
        await handleCheckoutCompleted(stripeEvent.data.object as Stripe.Checkout.Session, eventAt)
        break

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        await handleSubscriptionChange(stripeEvent.data.object as Stripe.Subscription, eventAt)
        break

      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(stripeEvent.data.object as Stripe.Subscription, eventAt)
        break

      case 'charge.refunded':
        await applyChargeRefund(stripe, userId, stripeEvent.data.object as Stripe.Charge, config)
        break

      case 'invoice.payment_failed': {
        const failedInvoice = stripeEvent.data.object as Stripe.Invoice
        console.log(`Payment failed for customer ${failedInvoice.customer}`)
        if (failedInvoice.customer) {
          const user = await prisma.user.findUnique({
            where: { stripeCustomerId: failedInvoice.customer as string }
          })
          if (user) {
            const invoiceTier = await resolveInvoiceCoachWattsTier(failedInvoice, user.id)
            if (!invoiceTier) {
              console.log(
                `Ignoring Stripe invoice.payment_failed ${failedInvoice.id} not matching a Coach Watts plan`
              )
              break
            }
            const amountFormatted = failedInvoice.amount_due
              ? `${(failedInvoice.amount_due / 100).toFixed(2)} ${failedInvoice.currency?.toUpperCase() || ''}`
              : undefined
            try {
              await dispatchTask('send-email', {
                userId: user.id,
                templateKey: 'PaymentFailed',
                eventKey: `INVOICE_PAYMENT_FAILED_${failedInvoice.id}`,
                idempotencyKey: `stripe-payment-failed:${failedInvoice.id}:${failedInvoice.attempt_count}`,
                audience: 'TRANSACTIONAL',
                subject: 'Action Required: Payment failed for your Coach Watts subscription',
                props: {
                  name: user.name || 'Athlete',
                  tier: invoiceTier,
                  amount: amountFormatted
                }
              })
            } catch (emailErr) {
              console.error('Failed to send payment failed email', emailErr)
            }
          }
        }
        break
      }

      case 'invoice.payment_succeeded': {
        const successInvoice = stripeEvent.data.object as Stripe.Invoice
        console.log(`Payment succeeded for customer ${successInvoice.customer}`)
        await recheckRefundedSubscriptions(userId)
        if (successInvoice.billing_reason === 'subscription_cycle' && successInvoice.customer) {
          const user = await prisma.user.findUnique({
            where: { stripeCustomerId: successInvoice.customer as string }
          })
          if (user) {
            const invoiceTier = await resolveInvoiceCoachWattsTier(successInvoice, user.id)
            if (!invoiceTier) {
              console.log(
                `Ignoring Stripe invoice.payment_succeeded ${successInvoice.id} not matching a Coach Watts plan`
              )
              break
            }
            const amountFormatted = successInvoice.amount_paid
              ? `${(successInvoice.amount_paid / 100).toFixed(2)} ${successInvoice.currency?.toUpperCase() || ''}`
              : undefined
            try {
              await dispatchTask('send-email', {
                userId: user.id,
                templateKey: 'PaymentSucceeded',
                eventKey: `INVOICE_PAYMENT_SUCCEEDED_${successInvoice.id}`,
                idempotencyKey: `stripe-payment-succeeded:${successInvoice.id}`,
                audience: 'TRANSACTIONAL',
                subject: 'Receipt for your Coach Watts subscription payment',
                props: {
                  name: user.name || 'Athlete',
                  tier: invoiceTier,
                  amount: amountFormatted
                }
              })
            } catch (emailErr) {
              console.error('Failed to send payment succeeded email', emailErr)
            }
          }
        }
        break
      }

      default:
        console.log(`Unhandled event type: ${stripeEvent.type}`)
    }

    return { received: true }
  } catch (error: any) {
    console.error('Error processing webhook:', error)
    if (error.stack) console.error(error.stack)
    throw createError({
      statusCode: 500,
      message: 'Webhook processing failed'
    })
  }
})
