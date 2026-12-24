import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import { reconcileRevenueCatSubscriber } from '../../../../server/utils/revenuecat'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

const config = vi.hoisted(() => ({
  revenueCatWebhookAuthorization: 'secret',
  revenueCatSecretApiKey: 'rc_key'
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getHeader', () => 'secret')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))

vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  const lifecycle = {
    create: vi.fn(async () => ({ id: 'claim_1' })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({}))
  }
  const findFirst = vi.fn(async () => db.users[0])
  const user = { ...db.prisma.user, findFirst }
  return { db, prisma: { ...db.prisma, user, subscriptionLifecycleEvent: lifecycle } }
})

vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }
const { prisma } = dbModule as any

const DAY = 86_400_000
const now = Date.now()
const future = new Date(now + 30 * DAY)
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const paid = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const row = (overrides = {}) => ({
  id: 'row_1',
  provider: 'STRIPE',
  externalId: 'sub_1',
  productId: 'prod_pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: future,
  lastEventAt: new Date(now - DAY),
  ...overrides
})

const webhook = async (event: Record<string, unknown>) => {
  const handler = (await import('../../../../server/api/webhooks/revenuecat.post')).default
  return handler({
    body: {
      event: {
        id: 'evt_1',
        type: 'RENEWAL',
        event_timestamp_ms: now,
        app_user_id: 'user_1',
        store: 'STRIPE',
        product_id: 'prod_pro',
        entitlement_ids: ['pro'],
        expiration_at_ms: future.getTime(),
        ...event
      }
    }
  } as any)
}

const reconcile = (subscriptions: Record<string, unknown>) => {
  const products = Object.keys(subscriptions)
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({
      request_date: new Date(now).toISOString(),
      subscriber: {
        management_url: 'https://billing.example/manage',
        entitlements: { pro: { product_identifier: products[0] } },
        subscriptions
      }
    }))
  )
  return reconcileRevenueCatSubscriber('user_1')
}
const stripeItem = (overrides = {}) => ({
  store: 'stripe',
  expires_date: future.toISOString(),
  store_transaction_id: 'sub_1',
  ...overrides
})

describe('RevenueCat reports about Stripe subscriptions', () => {
  beforeEach(() => vi.clearAllMocks())

  describe.each([
    ['webhook', (id: string) => webhook({ original_transaction_id: id })],
    ['reconcile', (id: string) => reconcile({ prod_pro: stripeItem({ store_transaction_id: id }) })]
  ])('%s', (_name, report) => {
    it.each([
      ['unpaid', { status: 'CANCELED', entitlementEnd: null }, 'sub_1'],
      ['ended', { status: 'EXPIRED', entitlementEnd: new Date(now - DAY) }, null]
    ])('does not restore an %s subscription', async (_state, stored, stripeSubscriptionId) => {
      for (const id of ['sub_1', 'in_1']) {
        db.seed({ id: 'user_1', stripeSubscriptionId }, [row(stored)])

        await report(id)

        expect(db.users[0]).toMatchObject(none)
        expect(db.rows).toHaveLength(1)
        expect(db.rows[0]).toMatchObject({ ...stored, lastEventAt: new Date(now - DAY) })
      }
    })

    it('leaves the timing and tier of a paid subscription to Stripe', async () => {
      db.seed({ id: 'user_1', stripeSubscriptionId: 'sub_1', ...paid }, [row()])

      await report('sub_1')

      expect(db.users[0]).toMatchObject(paid)
      expect(db.rows[0]).toMatchObject(row())
    })
  })

  it('links the webhook event to the Stripe row', async () => {
    db.seed({ id: 'user_1', stripeSubscriptionId: 'sub_1', ...paid }, [row()])

    await expect(webhook({})).resolves.toEqual({ received: true, stale: false })

    expect(prisma.subscriptionLifecycleEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { providerSubscriptionId: 'row_1', userId: 'user_1', provider: 'STRIPE' }
      })
    )
  })

  it('stores the management link on the Stripe row', async () => {
    db.seed({ id: 'user_1', stripeSubscriptionId: 'sub_1', ...paid }, [row()])

    await reconcile({ prod_pro: stripeItem() })

    expect(db.rows[0]!.managementUrl).toBe('https://billing.example/manage')
  })

  it('still revokes a refunded subscription', async () => {
    for (const refund of [
      () =>
        webhook({
          type: 'CANCELLATION',
          cancel_reason: 'CUSTOMER_SUPPORT',
          original_transaction_id: 'sub_1'
        }),
      () => reconcile({ prod_pro: stripeItem({ refunded_at: new Date(now).toISOString() }) })
    ]) {
      db.seed({ id: 'user_1', stripeSubscriptionId: 'sub_1', ...paid }, [row()])

      await refund()

      expect(db.users[0]).toMatchObject(none)
      expect(db.rows[0]!.status).toBe('REVOKED')
    }
  })

  it('keeps the current subscription when an older one was refunded or ended', async () => {
    const old = { status: 'EXPIRED', entitlementEnd: new Date(now - DAY) }
    for (const report of [
      { store_transaction_id: 'sub_1', refunded_at: new Date(now).toISOString() },
      { store_transaction_id: 'in_1', refunded_at: new Date(now).toISOString() },
      { store_transaction_id: 'sub_1', expires_date: new Date(now - DAY).toISOString() }
    ]) {
      db.seed({ id: 'user_1', stripeSubscriptionId: 'sub_2', ...paid }, [
        row(old),
        row({ id: 'row_2', externalId: 'sub_2' })
      ])

      await reconcile({ prod_pro: stripeItem(report) })

      expect(db.users[0]).toMatchObject(paid)
      expect(db.rows[1]!.status).toBe('ACTIVE')
    }
  })

  it('keeps a Stripe plan without a row when a store plan is reconciled', async () => {
    db.seed({ id: 'user_1', stripeSubscriptionId: 'sub_1', ...paid })

    await reconcile({
      store_pro: { store: 'app_store', expires_date: new Date(now + DAY).toISOString() },
      prod_pro: stripeItem()
    })

    expect(db.users[0]).toMatchObject(paid)
    expect(db.rows.map((item) => item.provider).sort()).toEqual(['APPLE', 'STRIPE'])
  })

  it('still updates Apple plans', async () => {
    db.seed({ id: 'user_1' })

    await webhook({ store: 'APP_STORE', product_id: 'store_pro' })

    expect(db.users[0]).toMatchObject(paid)
  })
})
