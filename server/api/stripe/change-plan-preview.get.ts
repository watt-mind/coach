import { z } from 'zod/v3'
import type { PlanChangePreview } from '../../../shared/plan-change-preview'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { stripe } from '../../utils/stripe'
import { readProrationBehavior } from '../../utils/stripe-proration'
import { assertPublishedStripePrice } from '../../utils/stripe-price-catalog'

const querySchema = z.object({ priceId: z.string() })

/** What a plan change costs now, or null when nothing is charged now or Stripe can't tell. */
export default defineEventHandler(async (event): Promise<PlanChangePreview | null> => {
  const session = await getServerSession(event)
  if (!session?.user?.id) throw createError({ statusCode: 401, message: 'Unauthorized' })
  if (session.user.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Billing is not available while acting as an athlete'
    })
  }
  const { priceId } = querySchema.parse(getQuery(event))
  const config = useRuntimeConfig()
  const targetPrice = assertPublishedStripePrice(priceId, config.public)

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { stripeSubscriptionId: true }
  })
  if (!user?.stripeSubscriptionId) return null

  try {
    const subscription = await stripe.subscriptions.retrieve(user.stripeSubscriptionId)
    const item = subscription.items.data[0]
    if (!item || !['active', 'trialing', 'past_due'].includes(subscription.status)) return null
    // Such a change is refused until the subscription is renewed.
    if (subscription.cancel_at_period_end || subscription.cancel_at) return null
    const behavior = await readProrationBehavior(stripe, subscription, targetPrice, config)
    if (behavior !== 'always_invoice') return null

    const prorationDate = Math.floor(Date.now() / 1000)
    const invoice = await stripe.invoices.createPreview({
      subscription: subscription.id,
      subscription_details: {
        items: [{ id: item.id, price: priceId }],
        proration_behavior: behavior,
        proration_date: prorationDate
      }
    })
    // A preview can also hold a later renewal, or an open credit from an earlier change that the
    // charge leaves out. Only lines of this change say what is due now: its prorations start exactly
    // at its date, the first period after a change of the interval a moment later.
    const hasOtherLines = invoice.lines.data.some((line) => {
      const isProration =
        line.parent?.invoice_item_details?.proration ||
        line.parent?.subscription_item_details?.proration
      return Math.abs(line.period.start - prorationDate) > (isProration ? 0 : 60)
    })
    if (hasOtherLines || invoice.lines.has_more) return null

    return {
      amount: invoice.amount_due / 100,
      currency: invoice.currency,
      prorationDate,
      currentPriceId: item.price.id
    }
  } catch (error) {
    // The dialog then explains the charge without the amount.
    console.error('[stripe] Failed to preview a plan change', error)
    return null
  }
})
