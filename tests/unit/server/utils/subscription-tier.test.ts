import { describe, expect, it, vi } from 'vitest'
import { resolveSubscriptionTier } from '../../../../server/utils/subscription-tier'

const stripe = { products: { retrieve: vi.fn() } } as any
const itemWith = (id: string) => ({ price: { id } }) as any

describe('resolveSubscriptionTier', () => {
  it.each([
    ['price_supporter', 'SUPPORTER'],
    ['price_pro_eur', 'PRO']
  ])('knows %s when only the public price ids are set', async (priceId, tier) => {
    const config = {
      stripeSupporterMonthlyPriceId: '',
      stripeProAnnualEurPriceId: '',
      public: {
        stripeSupporterMonthlyPriceId: 'price_supporter',
        stripeProAnnualEurPriceId: 'price_pro_eur'
      }
    }

    expect(await resolveSubscriptionTier(itemWith(priceId), config, stripe)).toBe(tier)
  })

  it('refuses an unknown price', async () => {
    const config = { stripeProMonthlyPriceId: '', public: { stripeProMonthlyPriceId: '' } }

    await expect(resolveSubscriptionTier(itemWith('price_x'), config, stripe)).rejects.toThrow(
      'price_x'
    )
    await expect(resolveSubscriptionTier(undefined, config, stripe)).rejects.toThrow('unknown')
  })
})
