import { describe, expect, it, vi } from 'vitest'
import * as dbModule from '../../../../server/utils/db'
import {
  grantLifetimeSubscription,
  isLifetimeSubscriber,
  revokeLifetimeSubscription,
  stripeBillingResetData
} from '../../../../server/utils/lifetime-subscription'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

describe('lifetime-subscription helpers', () => {
  it('detects CONTRIBUTOR as lifetime access', () => {
    expect(isLifetimeSubscriber({ subscriptionStatus: 'CONTRIBUTOR' })).toBe(true)
    expect(isLifetimeSubscriber({ subscriptionStatus: 'ACTIVE' })).toBe(false)
  })

  it('preserves tier/status when clearing Stripe ids for lifetime users', () => {
    expect(stripeBillingResetData(true)).toEqual({
      stripeCustomerId: null,
      stripeSubscriptionId: null
    })
  })

  it('resets billing fields for non-lifetime users', () => {
    expect(stripeBillingResetData(false)).toEqual({
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null,
      pendingSubscriptionTier: null,
      pendingSubscriptionPeriodEnd: null
    })
  })
})

describe('lifetime access next to a plan', () => {
  const end = new Date(Date.now() + 20 * 86_400_000)
  const plan = {
    subscriptionTier: 'SUPPORTER',
    subscriptionStatus: 'ACTIVE',
    subscriptionPeriodEnd: end
  }
  const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
  const lifetime = { id: 'user_1', subscriptionTier: 'PRO', subscriptionStatus: 'CONTRIBUTOR' }
  const row = (overrides = {}) => ({
    provider: 'STRIPE',
    externalId: 'sub_paid',
    productId: 'prod_supporter',
    tier: 'SUPPORTER',
    status: 'ACTIVE',
    entitlementEnd: end,
    ...overrides
  })

  it('gives back a plan that only the user fields knew', async () => {
    db.seed({ id: 'user_1', ...plan, stripeSubscriptionId: 'sub_paid' })

    await grantLifetimeSubscription('user_1')
    expect(db.users[0]).toMatchObject(lifetime)

    await expect(revokeLifetimeSubscription('user_1')).resolves.toMatchObject(plan)
    expect(db.users[0]).toMatchObject({ ...plan, stripeSubscriptionId: 'sub_paid' })
  })

  describe('from the old Stripe account', () => {
    const missing = async () => {
      throw Object.assign(new Error('No such object'), { code: 'resource_missing' })
    }
    const stripeWith = (customer: () => Promise<any>, retrieve: () => Promise<any> = missing) =>
      ({ customers: { retrieve: customer }, subscriptions: { retrieve } }) as any
    const seedPlan = (overrides = {}) =>
      db.seed({
        id: 'user_1',
        ...plan,
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_paid',
        ...overrides
      })
    const grantAndRevokeLater = async (client?: any) => {
      await grantLifetimeSubscription('user_1', 'PRO', client)
      expect(db.users[0]).toMatchObject(lifetime)
      vi.useFakeTimers({ now: end.getTime() + 86_400_000 })
      try {
        await revokeLifetimeSubscription('user_1')
      } finally {
        vi.useRealTimers()
      }
    }

    it.each([
      ['customer', missing],
      ['subscription', async () => ({ id: 'cus_1' })]
    ])('comes back after its stored end when Stripe has no such %s', async (_name, customer) => {
      seedPlan()

      await grantAndRevokeLater(stripeWith(customer))

      expect(db.users[0]).toMatchObject({ ...plan, subscriptionPeriodEnd: null })
    })

    it.each([
      [
        'a subscription Stripe knows',
        {},
        stripeWith(
          async () => ({ id: 'cus_1' }),
          async () => ({ id: 'sub_paid', status: 'active' })
        )
      ],
      ['a deleted customer', {}, stripeWith(async () => ({ id: 'cus_1', deleted: true }))],
      [
        'a known customer without a subscription id',
        { stripeSubscriptionId: null },
        stripeWith(async () => ({ id: 'cus_1' }))
      ]
    ])('is not assumed for %s', async (_name, overrides, client) => {
      seedPlan(overrides)

      await grantAndRevokeLater(client)

      expect(db.users[0]).toMatchObject(none)
    })

    it('stops the grant when Stripe cannot be read', async () => {
      seedPlan()
      const unavailable = async () => {
        throw new Error('unavailable')
      }

      await expect(
        grantLifetimeSubscription('user_1', 'PRO', stripeWith(unavailable))
      ).rejects.toThrow('unavailable')
      expect(db.users[0]).toMatchObject(plan)
    })
  })

  it.each([
    ['a Stripe plan', row(), plan, 'sub_paid'],
    [
      'a store plan',
      row({ provider: 'APPLE', externalId: 'user_1:APPLE:supporter' }),
      plan,
      'sub_ended'
    ],
    [
      'a plan kept from the old Stripe account',
      row({ entitlementEnd: null, rawStatus: 'OLD_STRIPE_ACCOUNT_KEPT' }),
      { ...plan, subscriptionPeriodEnd: null },
      'sub_paid'
    ],
    ['a plan that has ended', row({ status: 'EXPIRED' }), none, 'sub_ended']
  ])('is replaced by %s when it is revoked', async (_name, stored, expected, stripeId) => {
    db.seed({ ...lifetime, stripeSubscriptionId: 'sub_ended' }, [stored])

    await revokeLifetimeSubscription('user_1')

    expect(db.users[0]).toMatchObject({ ...expected, stripeSubscriptionId: stripeId })
  })
})
