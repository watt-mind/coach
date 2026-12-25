type PriceSlot = {
  tier: 'supporter' | 'pro'
  interval: 'monthly' | 'annual'
  currency: 'usd' | 'eur'
  configKey: string
}

const PRICE_SLOTS: PriceSlot[] = [
  {
    tier: 'supporter',
    interval: 'monthly',
    currency: 'usd',
    configKey: 'stripeSupporterMonthlyPriceId'
  },
  {
    tier: 'supporter',
    interval: 'annual',
    currency: 'usd',
    configKey: 'stripeSupporterAnnualPriceId'
  },
  {
    tier: 'supporter',
    interval: 'monthly',
    currency: 'eur',
    configKey: 'stripeSupporterMonthlyEurPriceId'
  },
  {
    tier: 'supporter',
    interval: 'annual',
    currency: 'eur',
    configKey: 'stripeSupporterAnnualEurPriceId'
  },
  { tier: 'pro', interval: 'monthly', currency: 'usd', configKey: 'stripeProMonthlyPriceId' },
  { tier: 'pro', interval: 'annual', currency: 'usd', configKey: 'stripeProAnnualPriceId' },
  { tier: 'pro', interval: 'monthly', currency: 'eur', configKey: 'stripeProMonthlyEurPriceId' },
  { tier: 'pro', interval: 'annual', currency: 'eur', configKey: 'stripeProAnnualEurPriceId' }
]

/** The published prices: every slot that has a price id in the public runtime configuration. */
export function stripePriceSlots(publicConfig: object): Array<PriceSlot & { priceId: string }> {
  const config = publicConfig as Record<string, unknown>
  return PRICE_SLOTS.flatMap((slot) => {
    const priceId = config[slot.configKey]
    return typeof priceId === 'string' && priceId ? [{ ...slot, priceId }] : []
  })
}

/** Refuse a purchase of, or change to, a price that is not published. */
export function assertPublishedStripePrice(priceId: string, publicConfig: object) {
  const published = stripePriceSlots(publicConfig).find((slot) => slot.priceId === priceId)
  if (published) return published
  throw createError({
    statusCode: 400,
    message: 'This plan is not available. Reload the page and try again.'
  })
}
