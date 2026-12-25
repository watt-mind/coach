import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import { reconcileRevenueCatSubscriber } from '../../../../server/utils/revenuecat'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

const config = vi.hoisted(() => ({
  revenueCatSecretApiKey: 'rc_key',
  subscriptionProProductIds: 'pro_a,pro_b',
  revenueCatAcceptSandbox: undefined as unknown
}))

vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))
vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})
vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const now = Date.now()
const future = new Date(now + 30 * 86_400_000)
const paid = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const free = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }

const reconcile = (
  subscriptions: Record<string, Record<string, unknown>>,
  options?: { keepMissing: boolean }
) => {
  const items = Object.entries(subscriptions).map(([product, item]) => [
    product,
    { store: 'app_store', expires_date: future.toISOString(), ...item }
  ])
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({
      request_date: new Date(now).toISOString(),
      subscriber: { subscriptions: Object.fromEntries(items) }
    }))
  )
  return reconcileRevenueCatSubscriber('user_1', undefined, options)
}
const sandboxItems = [
  { is_sandbox: true, store_transaction_id: '2000000123' },
  { store_transaction_id: 'test_123' }
]

describe('sandbox purchases in a reconcile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    config.revenueCatAcceptSandbox = 'false'
    db.seed({ id: 'user_1', ...free })
  })

  it.each([undefined, '', 'false', 'TRUE', '1'])(
    'grant nothing when acceptance is set to %o',
    async (setting) => {
      config.revenueCatAcceptSandbox = setting
      for (const item of sandboxItems) {
        await reconcile({ pro_a: item })
        expect(db.rows).toHaveLength(0)
        expect(db.users[0]).toMatchObject(free)
      }
    }
  )

  it('are stored as sandbox when accepted', async () => {
    config.revenueCatAcceptSandbox = 'true'
    for (const item of sandboxItems) {
      db.seed({ id: 'user_1', ...free })
      await reconcile({ pro_a: item })
      expect(db.rows[0]).toMatchObject({ environment: 'SANDBOX', status: 'ACTIVE' })
      expect(db.users[0]).toMatchObject(paid)
    }
  })

  it.each([
    [{}],
    [{ is_sandbox: false }],
    [{ is_sandbox: false, store_transaction_id: 'test_123' }]
  ])('do not include the production purchase %o', async (item) => {
    await reconcile({ pro_a: item, pro_b: sandboxItems[0]! })

    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({ productId: 'pro_a', environment: 'PRODUCTION' })
    expect(db.users[0]).toMatchObject(paid)
  })

  it('leave a stored production plan of the same product alone', async () => {
    const row = {
      userId: 'user_1',
      provider: 'APPLE',
      externalId: 'user_1:APPLE:pro_a',
      productId: 'pro_a',
      tier: 'PRO',
      status: 'ACTIVE',
      environment: 'PRODUCTION',
      entitlementEnd: future
    }
    db.seed({ id: 'user_1', ...paid }, [row])

    await reconcile({
      pro_a: { ...sandboxItems[0], expires_date: new Date(now - 1).toISOString() }
    })

    expect(db.rows).toEqual([row])
    expect(db.users[0]).toMatchObject(paid)
  })
})

describe('a Google plan in a reconcile', () => {
  const store = 'play_store'
  const suffixed = {
    userId: 'user_1',
    provider: 'GOOGLE',
    externalId: 'user_1:GOOGLE:pro_a:monthly',
    productId: 'pro_a:monthly',
    tier: 'PRO',
    status: 'ACTIVE',
    entitlementEnd: future
  }

  it('moves to one row, with its base plan as the product', async () => {
    db.seed({ id: 'user_1', ...paid }, [suffixed])

    await reconcile({ pro_a: { store, product_plan_identifier: 'monthly' } })

    expect(db.rows.map((r) => [r.externalId, r.productId, r.status])).toEqual([
      ['user_1:GOOGLE:pro_a:monthly', 'pro_a:monthly', 'EXPIRED'],
      ['user_1:GOOGLE:pro_a', 'pro_a:monthly', 'ACTIVE']
    ])
    expect(db.users[0]).toMatchObject(paid)
  })

  it('keeps an earlier row when its product has no mapping', async () => {
    const row = { ...suffixed, externalId: 'user_1:GOOGLE:gone:monthly', productId: 'gone:monthly' }
    db.seed({ id: 'user_1', ...paid }, [row])

    await reconcile({ gone: { store } })

    expect(db.rows).toEqual([row])
    expect(db.users[0]).toMatchObject(paid)
  })

  const annual = { store, product_plan_identifier: 'annual' }
  const monthly = {
    store,
    product_plan_identifier: 'monthly',
    expires_date: new Date(now - 1000).toISOString()
  }
  it.each([
    [{ 'pro_a:annual': annual, 'pro_a:monthly': monthly }],
    [{ 'pro_a:monthly': monthly, 'pro_a:annual': annual }]
  ])('keeps access while one of its base plans is paid (%o)', async (subscriptions) => {
    db.seed({ id: 'user_1', ...free })

    await reconcile(subscriptions)

    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({
      externalId: 'user_1:GOOGLE:pro_a',
      productId: 'pro_a:annual',
      status: 'ACTIVE'
    })
    expect(db.users[0]).toMatchObject(paid)
  })

  it('ends when all of its base plans have', async () => {
    db.seed({ id: 'user_1', ...paid }, [{ ...suffixed, externalId: 'user_1:GOOGLE:pro_a' }])

    await reconcile({
      'pro_a:monthly': monthly,
      'pro_a:annual': { ...annual, refunded_at: monthly.expires_date }
    })

    expect(db.users[0]).toMatchObject(free)
  })

  it('ends when RevenueCat no longer lists it', async () => {
    db.seed({ id: 'user_1', ...paid }, [suffixed])

    await reconcile({})

    expect(db.users[0]).toMatchObject(free)
  })
})

describe('a plan that RevenueCat does not list (CW-1259)', () => {
  const row = (productId: string, entitlementEnd = future) => ({
    userId: 'user_1',
    provider: 'APPLE',
    externalId: `user_1:APPLE:${productId}`,
    productId,
    tier: 'PRO',
    status: 'ACTIVE',
    entitlementEnd
  })
  const keep = { keepMissing: true }
  const ended = new Date(now - 1000)

  it('stays past its end while the only other plan has no mapping', async () => {
    db.seed({ id: 'user_1', ...paid }, [row('pro_a', ended)])

    await expect(reconcile({ gone: {} }, keep)).resolves.toEqual({
      missingIds: ['user_1:APPLE:pro_a'],
      hasListed: true
    })

    expect(db.users[0]).toMatchObject(paid)
  })

  it('does not hold back the refund of another plan', async () => {
    db.seed({ id: 'user_1', ...paid }, [row('pro_a'), row('pro_b')])

    await reconcile({ pro_b: { refunded_at: ended.toISOString() } }, keep)

    expect(db.rows.map((r) => [r.productId, r.status])).toEqual([
      ['pro_a', 'ACTIVE'],
      ['pro_b', 'REVOKED']
    ])
    expect(db.users[0]).toMatchObject(paid)
  })

  it.each([
    ['of a plan we never had', []],
    ['stored before', [{ ...row('pro_b'), status: 'REVOKED' }]]
  ])('stays past its end when the refund is %s', async (_name, others) => {
    db.seed({ id: 'user_1', ...paid }, [row('pro_a', ended), ...others])

    await reconcile({ pro_b: { refunded_at: ended.toISOString() } }, keep)

    expect(db.rows).toHaveLength(1 + others.length)
    expect(db.users[0]).toMatchObject(paid)
  })
})

it('stops waiting for RevenueCat after some seconds', async () => {
  db.seed({ id: 'user_1', ...free })

  await reconcile({})

  expect(globalThis.$fetch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ timeout: 12_000 })
  )
})
