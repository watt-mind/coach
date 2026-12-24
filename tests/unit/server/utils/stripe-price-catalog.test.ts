import { beforeEach, describe, expect, it, vi } from 'vitest'

import { stripe } from '../../../../server/utils/stripe'
import {
  assertPublishedStripePrice,
  stripePriceSlots
} from '../../../../server/utils/stripe-price-catalog'

const config = vi.hoisted(() => ({
  public: {
    siteUrl: 'http://localhost:3099',
    stripePublishableKey: 'pk_test',
    stripeSupporterMonthlyPriceId: 'price_sm_usd',
    stripeSupporterAnnualPriceId: 'price_sa_usd',
    stripeSupporterMonthlyEurPriceId: 'price_sm_eur',
    stripeSupporterAnnualEurPriceId: 'price_sa_eur',
    stripeProMonthlyPriceId: 'price_pm_usd',
    stripeProAnnualPriceId: 'price_pa_usd',
    stripeProMonthlyEurPriceId: 'price_pm_eur',
    stripeProAnnualEurPriceId: 'price_pa_eur'
  }
}))

vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('defineCachedEventHandler', (fn: any) => fn)
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))
vi.mock('../../../../server/utils/stripe', () => ({ stripe: { prices: { retrieve: vi.fn() } } }))

const published = [
  'price_sm_usd',
  'price_sa_usd',
  'price_sm_eur',
  'price_sa_eur',
  'price_pm_usd',
  'price_pa_usd',
  'price_pm_eur',
  'price_pa_eur'
]

describe('Stripe price catalog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('accepts every configured price', () => {
    expect(stripePriceSlots(config.public).map((slot) => slot.priceId)).toEqual(published)
    for (const priceId of published) {
      expect(() => assertPublishedStripePrice(priceId, config.public)).not.toThrow()
    }
  })

  it.each(['price_other', '', 'pk_test'])('refuses "%s"', (priceId) => {
    const partial = { ...config.public, stripeProAnnualPriceId: '', stripeProMonthlyPriceId: '' }
    expect(() => assertPublishedStripePrice(priceId, partial)).toThrow(
      expect.objectContaining({ statusCode: 400 })
    )
  })

  it('refuses everything when no price is configured', () => {
    for (const priceId of ['price_pm_usd', '', 'undefined']) {
      expect(() => assertPublishedStripePrice(priceId, {})).toThrow(
        expect.objectContaining({ statusCode: 400 })
      )
    }
  })

  it('lists the same prices for the pricing page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(stripe.prices.retrieve).mockImplementation((async (id: string) => {
      if (id === 'price_sa_usd') throw new Error('No such price')
      return { unit_amount: id === 'price_sm_eur' ? null : 999 }
    }) as any)
    const handler = (await import('../../../../server/api/stripe/prices.get')).default as any

    const { prices } = await handler({})

    expect(prices).toHaveLength(6)
    expect(prices[0]).toEqual({
      tier: 'supporter',
      interval: 'monthly',
      currency: 'usd',
      amount: 9.99,
      priceId: 'price_sm_usd'
    })
    expect(prices[5]).toEqual({
      tier: 'pro',
      interval: 'annual',
      currency: 'eur',
      amount: 9.99,
      priceId: 'price_pa_eur'
    })
  })
})
