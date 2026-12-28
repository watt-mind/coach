import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import {
  ensureLegacyStripeSubscription,
  recomputeCanonicalSubscription,
  subscriptionSummary
} from '../../../../server/utils/provider-subscriptions'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({ stripeSecretKey: 'sk_test' }) }))

vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})

vi.mock('../../../../server/utils/partner-campaigns', () => ({
  getActivePromotionalGrant: vi.fn(async () => null)
}))

vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const DAY = 86_400_000
const stripeEnd = new Date(Date.now() + 30 * DAY)
const storeEnd = new Date(Date.now() + 200 * DAY)

const legacyUser = {
  id: 'user_1',
  stripeSubscriptionId: 'sub_1',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: stripeEnd
}
const stripeRow = (overrides = {}) => ({
  provider: 'STRIPE',
  externalId: 'sub_1',
  productId: 'prod_supporter',
  tier: 'SUPPORTER',
  status: 'ACTIVE',
  rawStatus: 'active',
  entitlementEnd: stripeEnd,
  lastEventId: 'evt_1',
  lastEventAt: new Date(Date.now() - DAY),
  ...overrides
})
const storeRow = (overrides = {}) => ({
  provider: 'APPLE',
  externalId: 'store_1',
  productId: 'store_pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: storeEnd,
  ...overrides
})

describe('recomputeCanonicalSubscription with equal tiers', () => {
  const canceled = stripeRow({ tier: 'PRO', status: 'CANCELED' })

  it.each([
    ['the later end', canceled, storeRow(), 'ACTIVE', storeEnd],
    [
      'the later end over status',
      stripeRow({ tier: 'PRO' }),
      storeRow({ status: 'CANCELED' }),
      'CANCELED',
      storeEnd
    ],
    ['no end', storeRow(), stripeRow({ tier: 'PRO', entitlementEnd: null }), 'ACTIVE', null],
    ['the active one', canceled, storeRow({ entitlementEnd: stripeEnd }), 'ACTIVE', stripeEnd]
  ])('prefers %s in any row order', async (_name, a, b, status, end) => {
    for (const rows of [
      [a, b],
      [b, a]
    ]) {
      db.seed({ id: 'user_1' }, rows)
      await recomputeCanonicalSubscription('user_1')
      expect(db.users[0]).toMatchObject({
        subscriptionTier: 'PRO',
        subscriptionStatus: status,
        subscriptionPeriodEnd: end
      })
    }
  })
})

describe('ensureLegacyStripeSubscription', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['APPLE', 'GOOGLE'])(
    'keeps the Stripe row as Stripe reported it next to a better %s plan',
    async (provider) => {
      db.seed(legacyUser, [stripeRow(), storeRow({ provider })])
      await recomputeCanonicalSubscription('user_1')
      expect(db.users[0]).toMatchObject({
        subscriptionTier: 'PRO',
        subscriptionPeriodEnd: storeEnd
      })
      const before = { ...db.rows[0] }

      await subscriptionSummary('user_1')
      await subscriptionSummary('user_1')
      expect(db.rows[0]).toEqual(before)

      db.rows[1]!.status = 'REVOKED'
      await recomputeCanonicalSubscription('user_1')
      expect(db.users[0]).toMatchObject({
        subscriptionTier: 'SUPPORTER',
        subscriptionPeriodEnd: stripeEnd
      })
    }
  )

  it.each(['APPLE', 'GOOGLE'])('does not copy a %s plan to a new Stripe row', async (provider) => {
    db.seed({ ...legacyUser, subscriptionPeriodEnd: storeEnd }, [storeRow({ provider })])

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows).toHaveLength(1)
  })

  it.each([
    ['ACTIVE', 'ACTIVE'],
    ['CANCELED', 'CANCELED'],
    ['PAST_DUE', 'PAST_DUE'],
    ['UNPAID', 'UNKNOWN'],
    ['NONE', 'UNKNOWN']
  ])('backfills a legacy %s user once', async (subscriptionStatus, status) => {
    db.seed({ ...legacyUser, subscriptionStatus })

    await Promise.all([
      ensureLegacyStripeSubscription('user_1'),
      ensureLegacyStripeSubscription('user_1')
    ])
    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows).toEqual([
      expect.objectContaining({
        userId: 'user_1',
        provider: 'STRIPE',
        externalId: 'sub_1',
        productId: 'legacy:pro',
        tier: 'PRO',
        status,
        entitlementEnd: stripeEnd
      })
    ])
  })

  it.each([
    ['without a row', []],
    [
      'with a copied row',
      [
        stripeRow({
          productId: 'legacy:pro',
          tier: 'PRO',
          lastEventAt: null,
          entitlementEnd: new Date(0)
        })
      ]
    ]
  ])('keeps an active plan whose stored end has passed, %s', async (_name, rows) => {
    db.seed({ ...legacyUser, subscriptionPeriodEnd: new Date(0) }, rows)

    await ensureLegacyStripeSubscription('user_1')
    await recomputeCanonicalSubscription('user_1')

    expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
  })

  it.each([
    ['a canceled plan', { subscriptionStatus: 'CANCELED' }, []],
    ['a row that Stripe reported', {}, [stripeRow({ tier: 'PRO', entitlementEnd: new Date(0) })]]
  ])('leaves the passed end of %s', async (_name, overrides, rows) => {
    db.seed({ ...legacyUser, subscriptionPeriodEnd: new Date(0), ...overrides }, rows)

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows[0]!.entitlementEnd).toEqual(new Date(0))
  })

  it('backfills a Stripe plan that differs from an old store plan', async () => {
    db.seed(legacyUser, [storeRow({ status: 'EXPIRED', entitlementEnd: new Date(0) })])

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows[1]).toMatchObject({ externalId: 'sub_1', entitlementEnd: stripeEnd })
  })

  it('does not overwrite a row written by a webhook during the backfill', async () => {
    db.seed(legacyUser)
    const authoritative = { userId: 'user_1', ...stripeRow() }
    db.prisma.user.findUnique.mockImplementationOnce(async () => {
      db.rows.push({ ...authoritative })
      return { ...db.users[0], providerSubscriptions: [] }
    })

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows).toEqual([authoritative])
  })

  it.each([
    ['a free user', { subscriptionTier: 'FREE' }],
    ['a user without a Stripe subscription', { stripeSubscriptionId: null }],
    ['a contributor', { subscriptionStatus: 'CONTRIBUTOR' }]
  ])('writes nothing for %s', async (_name, overrides) => {
    db.seed({ ...legacyUser, ...overrides })

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows).toEqual([])
  })

  it('expires duplicates of the live Stripe row', async () => {
    db.seed(legacyUser, [stripeRow({ tier: 'PRO' }), stripeRow({ externalId: 'user_1:STRIPE:p' })])

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows.map((row) => row.status)).toEqual(['ACTIVE', 'EXPIRED'])
  })

  it('keeps a newer paid row while the user still points at an ended subscription', async () => {
    db.seed(legacyUser, [
      stripeRow({ status: 'EXPIRED' }),
      stripeRow({ externalId: 'sub_2', tier: 'PRO' })
    ])

    await ensureLegacyStripeSubscription('user_1')

    expect(db.rows.map((row) => row.status)).toEqual(['EXPIRED', 'ACTIVE'])
  })

  it('suppresses store acquisition for an active paid user without Stripe ids', async () => {
    db.seed({ ...legacyUser, stripeCustomerId: null, stripeSubscriptionId: null })

    await expect(subscriptionSummary('user_1')).resolves.toMatchObject({
      tier: 'PRO',
      acquisitionSuppressed: true
    })
  })

  it('does not suppress store acquisition when a canceled plan without Stripe ids ended in the past', async () => {
    db.seed({
      ...legacyUser,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionStatus: 'CANCELED',
      subscriptionPeriodEnd: new Date(0)
    })

    await expect(subscriptionSummary('user_1')).resolves.toMatchObject({
      tier: 'FREE',
      acquisitionSuppressed: false
    })
  })
})
