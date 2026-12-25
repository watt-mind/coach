import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import { stripe } from '../../../../server/utils/stripe'
import { ensureStripeCustomerForUser } from '../../../../server/utils/stripe-customer'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({}) }))
vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})
vi.mock('../../../../server/utils/stripe', () => ({
  stripe: {
    customers: { retrieve: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn() },
    subscriptions: { list: vi.fn(), retrieve: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const future = new Date(Date.now() + 86_400_000)
const user = {
  id: 'user_1',
  email: 'athlete@example.com',
  stripeCustomerId: 'cus_old',
  stripeSubscriptionId: 'sub_old',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const free = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }

const ensure = (options = {}) => ensureStripeCustomerForUser(user, options)
const candidates = (...ids: string[]) =>
  vi
    .mocked(stripe.customers.list)
    .mockResolvedValue({ data: ids.map((id) => ({ id, created: 1 })) } as any)

describe('ensureStripeCustomerForUser', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.seed(user)
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({ data: [] } as any)
    // Stripe still knows the subscription, so the plan was bought in this account and is over.
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue({
      id: 'sub_old',
      status: 'canceled'
    } as any)
    vi.mocked(stripe.customers.create).mockResolvedValue({ id: 'cus_created' } as any)
    candidates()
  })

  it('returns a customer that exists', async () => {
    vi.mocked(stripe.customers.retrieve).mockResolvedValue({ id: 'cus_old' } as any)

    await expect(ensure()).resolves.toEqual({ customerId: 'cus_old', source: 'existing' })

    expect(db.users[0]).toMatchObject(user)
    expect(stripe.customers.list).not.toHaveBeenCalled()
  })

  describe.each([
    ['deleted', () => Promise.resolve({ id: 'cus_old', deleted: true })],
    ['missing', () => Promise.reject(Object.assign(new Error(), { code: 'resource_missing' }))]
  ])('with a %s customer', (_name, retrieve) => {
    beforeEach(() => {
      vi.mocked(stripe.customers.retrieve).mockImplementation(retrieve as any)
    })

    it('links another customer with the same email', async () => {
      candidates('cus_other')

      await expect(ensure()).resolves.toEqual({ customerId: 'cus_other', source: 'reattached' })

      expect(db.users[0]).toMatchObject({
        ...free,
        stripeCustomerId: 'cus_other',
        stripeSubscriptionId: null
      })
      expect(stripe.customers.create).not.toHaveBeenCalled()
    })

    it('creates a customer when there is no other', async () => {
      await expect(ensure()).resolves.toEqual({ customerId: 'cus_created', source: 'created' })

      expect(db.users[0]!.stripeCustomerId).toBe('cus_created')
    })

    it('creates nothing when that is not allowed', async () => {
      await expect(ensure({ createIfMissing: false })).rejects.toMatchObject({ statusCode: 404 })

      expect(db.users[0]!.stripeCustomerId).toBeNull()
      expect(stripe.customers.create).not.toHaveBeenCalled()
    })

    it('keeps lifetime access', async () => {
      const lifetime = { subscriptionTier: 'PRO', subscriptionStatus: 'CONTRIBUTOR' }
      db.seed({ ...user, ...lifetime })

      await ensure()

      expect(db.users[0]).toMatchObject({ ...lifetime, stripeSubscriptionId: null })
    })

    it('ends the stored plan of the old customer', async () => {
      const plan = {
        provider: 'STRIPE',
        externalId: 'sub_old',
        productId: 'price_pro',
        tier: 'PRO',
        status: 'ACTIVE',
        entitlementEnd: future
      }
      db.seed(user, [plan])

      await ensure()

      expect(db.rows[0]).toMatchObject({ status: 'EXPIRED', entitlementEnd: null })
      expect(db.users[0]).toMatchObject(free)
    })

    it('keeps a plan from an app store', async () => {
      const plan = {
        provider: 'APPLE',
        externalId: 'store_1',
        tier: 'SUPPORTER',
        status: 'ACTIVE',
        entitlementEnd: future
      }
      db.seed(user, [plan])

      await ensure()

      expect(db.users[0]).toMatchObject({
        subscriptionTier: 'SUPPORTER',
        subscriptionStatus: 'ACTIVE',
        subscriptionPeriodEnd: future,
        stripeSubscriptionId: null
      })
    })
  })

  it('changes nothing when Stripe cannot be read', async () => {
    vi.mocked(stripe.customers.retrieve).mockRejectedValue(new Error('Stripe unavailable'))

    await expect(ensure()).rejects.toThrow('Stripe unavailable')

    expect(db.users[0]).toMatchObject(user)
    expect(stripe.customers.list).not.toHaveBeenCalled()
  })

  it('creates a new customer instead of attaching one owned by a deleted or different account', async () => {
    const newUser = {
      id: 'user_2',
      email: 'athlete@example.com',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null
    }
    db.seed(newUser)
    vi.mocked(stripe.customers.list).mockResolvedValue({
      data: [
        {
          id: 'cus_deleted_owner',
          created: 10,
          metadata: { userId: 'user_1', coachWattsDeletedUserId: 'user_1' }
        },
        {
          id: 'cus_other_owner',
          created: 9,
          metadata: { userId: 'user_99' }
        }
      ]
    } as any)
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({
      data: [
        {
          id: 'sub_canceled',
          status: 'canceled',
          items: { data: [{ price: { id: 'price_1', product: 'prod_TzxE2GeR4Tvs0b' } }] }
        }
      ]
    } as any)

    await expect(ensureStripeCustomerForUser(newUser)).resolves.toEqual({
      customerId: 'cus_created',
      source: 'created'
    })
    expect(stripe.customers.create).toHaveBeenCalledTimes(1)
    expect(stripe.customers.update).not.toHaveBeenCalled()
    expect(db.users[0]!.stripeCustomerId).toBe('cus_created')
  })

  it('skips a candidate customer already linked to another user in the database', async () => {
    const existingOwner = {
      id: 'user_existing',
      email: 'other@example.com',
      stripeCustomerId: 'cus_shared',
      stripeSubscriptionId: null,
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null
    }
    const newUser = {
      id: 'user_2',
      email: 'athlete@example.com',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null
    }
    db.users.splice(0, db.users.length, existingOwner as any, newUser as any)
    vi.mocked(stripe.customers.list).mockResolvedValue({
      data: [{ id: 'cus_shared', created: 5, metadata: {} }]
    } as any)

    await expect(ensureStripeCustomerForUser(newUser)).resolves.toEqual({
      customerId: 'cus_created',
      source: 'created'
    })
    expect(stripe.customers.create).toHaveBeenCalledTimes(1)
    expect(db.users[1]!.stripeCustomerId).toBe('cus_created')
  })

  it.each([
    ['whose account is gone', { userId: 'user_gone' }, 'cus_paying'],
    ['of a deleted account', { coachWattsDeletedUserId: 'user_gone' }, 'cus_paying'],
    ['of another account', { userId: 'user_existing' }, 'cus_created']
  ])(
    'gives a plan that is still charged back to its payer: customer %s',
    async (_, metadata, expected) => {
      const row = {
        email: 'other@example.com',
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        ...free
      }
      const newUser = { ...row, id: 'user_2', email: 'athlete@example.com' }
      db.users.splice(0, db.users.length, { ...row, id: 'user_existing' } as any, newUser as any)
      vi.mocked(stripe.customers.list).mockResolvedValue({
        data: [{ id: 'cus_paying', created: 5, metadata }]
      } as any)
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [
          {
            id: 'sub_live',
            status: 'active',
            items: { data: [{ price: { id: 'price_1', product: 'prod_TzxE2GeR4Tvs0b' } }] }
          }
        ]
      } as any)

      await expect(ensureStripeCustomerForUser(newUser)).resolves.toMatchObject({
        customerId: expected
      })
    }
  )
})
