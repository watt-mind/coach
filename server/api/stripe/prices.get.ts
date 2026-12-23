import { stripe } from '../../utils/stripe'
import { stripePriceSlots } from '../../utils/stripe-price-catalog'

export type StripePriceInfo = {
  tier: 'supporter' | 'pro'
  interval: 'monthly' | 'annual'
  currency: 'usd' | 'eur'
  /** Major units (9.99), so the client never does cent maths. */
  amount: number
  priceId: string
}

/**
 * Live price amounts for the configured Stripe price IDs.
 *
 * The pricing UI used to render hardcoded numbers and re-format the *same* USD
 * figure as EUR, so a mismatch between the constants and Stripe (or between the
 * USD and EUR price objects) would show one price and charge another. Reading
 * the amounts from Stripe keeps the page and the invoice in agreement, and lets
 * savings badges be computed instead of asserted.
 *
 * Cached for an hour: prices change rarely and this is on the public landing.
 */
export default defineCachedEventHandler(
  async (): Promise<{ prices: StripePriceInfo[] }> => {
    const config = useRuntimeConfig()
    const slots = stripePriceSlots(config.public)

    const prices = await Promise.all(
      slots.map(async (slot): Promise<StripePriceInfo | null> => {
        const { priceId } = slot
        try {
          const price = await stripe.prices.retrieve(priceId)
          if (price.unit_amount == null) return null
          return {
            tier: slot.tier,
            interval: slot.interval,
            currency: slot.currency,
            amount: price.unit_amount / 100,
            priceId
          }
        } catch (error) {
          // A missing or mistyped price id must not take the pricing page down;
          // the client falls back to its bundled constants.
          console.error(`[stripe] Failed to load price ${slot.configKey} (${priceId})`, error)
          return null
        }
      })
    )

    return { prices: prices.filter((price): price is StripePriceInfo => price !== null) }
  },
  { maxAge: 60 * 60, name: 'stripe-prices', getKey: () => 'all' }
)
