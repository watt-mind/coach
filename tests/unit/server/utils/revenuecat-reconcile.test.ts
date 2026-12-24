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

const reconcile = (subscriptions: Record<string, Record<string, unknown>>) => {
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
  return reconcileRevenueCatSubscriber('user_1')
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
