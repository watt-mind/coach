import { describe, expect, it, vi } from 'vitest'

import {
  LIVE_STRIPE_PRODUCT_IDS,
  resolveSubscriptionTier
} from '../../../../server/utils/subscription-tier'
import { resolveProviderProductTier } from '../../../../server/utils/provider-subscriptions'

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({}) }))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

const retrievePrice = vi.fn(async (_id: string) => ({ product: 'prod_TzuexUCZky0QUx' }))
const client = { prices: { retrieve: retrievePrice } } as any
const resolve = (price: Record<string, unknown>, config = {}) =>
  resolveSubscriptionTier({ price } as any, config, client)

describe('resolveSubscriptionTier', () => {
  it.each([
    ['prod_TzxEZD7zrUhb2x', 'SUPPORTER'],
    ['prod_TzuektMcE7KZQy', 'SUPPORTER'],
    ['prod_TzxE2GeR4Tvs0b', 'PRO'],
    ['prod_TzuexUCZky0QUx', 'PRO']
  ])('knows the live product %s without any variable', async (product, tier) => {
    await expect(resolve({ id: 'price_x', product })).resolves.toBe(tier)
    await expect(resolve({ id: 'price_x', product: { id: product } })).resolves.toBe(tier)
    expect(resolveProviderProductTier(product, [], {} as any)).toBe(tier)
  })

  it.each([
    [{ stripeProProductId: 'prod_x' }, 'PRO'],
    [{ stripeSupporterProductId: 'prod_x' }, 'SUPPORTER'],
    [{ subscriptionProProductIds: 'store_pro, prod_x' }, 'PRO'],
    [{ subscriptionSupporterProductIds: 'prod_x' }, 'SUPPORTER'],
    [{ stripeProAnnualEurPriceId: 'price_x' }, 'PRO'],
    [{ stripeSupporterMonthlyPriceId: 'price_x' }, 'SUPPORTER']
  ])('uses the configured id in %o', async (config, tier) => {
    await expect(resolve({ id: 'price_x', product: 'prod_x' }, config)).resolves.toBe(tier)
  })

  it.each([
    ['price_supporter', 'SUPPORTER'],
    ['price_pro_eur', 'PRO']
  ])('knows %s when only the public price ids are set', async (id, tier) => {
    const config = {
      stripeSupporterMonthlyPriceId: '',
      stripeProAnnualEurPriceId: '',
      public: {
        stripeSupporterMonthlyPriceId: 'price_supporter',
        stripeProAnnualEurPriceId: 'price_pro_eur'
      }
    }
    retrievePrice.mockClear()

    await expect(resolve({ id }, config)).resolves.toBe(tier)
    expect(retrievePrice).not.toHaveBeenCalled()
  })

  it('refuses an unknown price', async () => {
    const config = { stripeProMonthlyPriceId: '', public: { stripeProMonthlyPriceId: '' } }
    retrievePrice.mockResolvedValueOnce({ product: 'prod_other' })

    await expect(resolve({ id: 'price_x' }, config)).rejects.toThrow('price_x')
    await expect(resolveSubscriptionTier(undefined, config, client)).rejects.toThrow('unknown')
  })

  it('does not guess from names, metadata or lookup keys', async () => {
    const product = {
      id: 'prod_other',
      name: 'Training Pro',
      description: 'Supporter',
      metadata: { tier: 'pro' }
    }
    await expect(
      resolve(
        { id: 'price_other', product, nickname: 'Pro', lookup_key: 'pro' },
        { stripeProProductId: '' }
      )
    ).rejects.toThrow("Unknown Stripe product 'prod_other'")
  })

  it('reads the product of a price that comes without one', async () => {
    await expect(resolve({ id: 'price_old' })).resolves.toBe('PRO')
    expect(retrievePrice).toHaveBeenCalledWith('price_old')
  })

  it('lists each live product once', () => {
    const ids = Object.values(LIVE_STRIPE_PRODUCT_IDS).flat()
    expect(new Set(ids).size).toBe(4)
  })
})
