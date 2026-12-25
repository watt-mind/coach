import type Stripe from 'stripe'
import type { SubscriptionTier } from '@prisma/client'

type PaidTier = Exclude<SubscriptionTier, 'FREE'>

type StripePriceIds = {
  stripeSupporterMonthlyPriceId?: string
  stripeSupporterAnnualPriceId?: string
  stripeSupporterMonthlyEurPriceId?: string
  stripeSupporterAnnualEurPriceId?: string
  stripeProMonthlyPriceId?: string
  stripeProAnnualPriceId?: string
  stripeProMonthlyEurPriceId?: string
  stripeProAnnualEurPriceId?: string
}

type StripeTierConfig = StripePriceIds & {
  stripeSupporterProductId?: string
  stripeProProductId?: string
  subscriptionSupporterProductIds?: string
  subscriptionProProductIds?: string
  /** The price ids of the pricing page. A server can have only these set. */
  public?: StripePriceIds
}

/**
 * Our live Stripe products, current one first. They count next to the configured ids, so that a
 * missing variable cannot end a paid plan. The older ones still have subscribers.
 */
export const LIVE_STRIPE_PRODUCT_IDS: Record<PaidTier, string[]> = {
  SUPPORTER: ['prod_TzxEZD7zrUhb2x', 'prod_TzuektMcE7KZQy'],
  PRO: ['prod_TzxE2GeR4Tvs0b', 'prod_TzuexUCZky0QUx']
}

export function getPriceProductId(priceProduct: Stripe.Price['product']): string | null {
  if (!priceProduct) return null
  return typeof priceProduct === 'string' ? priceProduct : priceProduct.id
}

export function parseIdList(value: unknown): string[] {
  return typeof value === 'string'
    ? value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    : []
}

function findTier(id: string | null | undefined, ids: Record<PaidTier, unknown[]>) {
  if (!id) return null
  if (ids.SUPPORTER.includes(id)) return 'SUPPORTER'
  return ids.PRO.includes(id) ? 'PRO' : null
}

/**
 * The tier of one of our prices or products. The Stripe account is shared with other
 * applications, so a product's name says nothing and an unknown one throws.
 */
export async function resolveSubscriptionTier(
  item: Stripe.SubscriptionItem | undefined,
  config: StripeTierConfig,
  stripeClient: Stripe
): Promise<SubscriptionTier> {
  const priceId = item?.price?.id
  const priceConfigs: StripePriceIds[] = [config, config.public ?? {}]
  const priceTier = findTier(priceId, {
    SUPPORTER: priceConfigs.flatMap((ids) => [
      ids.stripeSupporterMonthlyPriceId,
      ids.stripeSupporterAnnualPriceId,
      ids.stripeSupporterMonthlyEurPriceId,
      ids.stripeSupporterAnnualEurPriceId
    ]),
    PRO: priceConfigs.flatMap((ids) => [
      ids.stripeProMonthlyPriceId,
      ids.stripeProAnnualPriceId,
      ids.stripeProMonthlyEurPriceId,
      ids.stripeProAnnualEurPriceId
    ])
  })
  if (priceTier) return priceTier

  let productId = getPriceProductId((item?.price?.product as Stripe.Price['product']) ?? null)
  // The next phase of a schedule only names its price.
  if (priceId && !productId) {
    productId = getPriceProductId((await stripeClient.prices.retrieve(priceId)).product)
  }

  const productTier =
    findTier(productId, {
      SUPPORTER: [
        config.stripeSupporterProductId,
        ...parseIdList(config.subscriptionSupporterProductIds)
      ],
      PRO: [config.stripeProProductId, ...parseIdList(config.subscriptionProProductIds)]
    }) ?? findTier(productId, LIVE_STRIPE_PRODUCT_IDS)
  if (productTier) return productTier

  throw new Error(
    `Unknown Stripe product '${productId || 'unknown'}' (price '${priceId || 'unknown'}'). If it is a Coach Watts plan, add it to SUBSCRIPTION_SUPPORTER_PRODUCT_IDS or SUBSCRIPTION_PRO_PRODUCT_IDS`
  )
}
