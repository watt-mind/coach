import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import { auditLogRepository } from '../../../../server/utils/repositories/auditLogRepository'
import { reconcileRevenueCatSubscriber } from '../../../../server/utils/revenuecat'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({ revenueCatSecretApiKey: 'rc_key' }) }))
vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})
vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const DAY = 86_400_000
const now = Date.now()
const future = new Date(now + 30 * DAY)
const paid = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const row = (overrides = {}) => ({
  userId: 'user_1',
  provider: 'APPLE',
  externalId: 'user_1:APPLE:retired',
  productId: 'retired',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: future,
  lastEventAt: new Date(now - DAY),
  ...overrides
})
const stripeRow = (overrides = {}) => row({ provider: 'STRIPE', externalId: 'sub_1', ...overrides })

const reconcile = (item: Record<string, unknown>) => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({
      request_date: new Date(now).toISOString(),
      subscriber: {
        subscriptions: {
          retired: { store: 'app_store', expires_date: future.toISOString(), ...item }
        }
      }
    }))
  )
  return reconcileRevenueCatSubscriber('user_1')
}
const refunded = { refunded_at: new Date(now - 1000).toISOString() }

describe('reconciling a product without a mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.seed({ id: 'user_1', ...paid }, [row()])
  })

  it.each([
    ['store', row(), refunded],
    ['open-ended', row({ entitlementEnd: null }), refunded],
    ['Stripe', stripeRow(), { ...refunded, store: 'stripe', store_transaction_id: 'sub_1' }]
  ])('ends a refunded %s plan that is already recorded', async (_name, stored, item) => {
    db.seed({ id: 'user_1', ...paid }, [stored])

    await reconcile(item)

    expect(db.users[0]).toMatchObject(none)
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({ status: 'REVOKED', tier: 'PRO' })
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'REVENUECAT_PRODUCT_MAPPING_FAILED' })
    )
  })

  it('keeps access while the plan is not refunded', async () => {
    await reconcile({})

    expect(db.users[0]).toMatchObject(paid)
    expect(db.rows[0]!.status).toBe('ACTIVE')
  })

  it('stores nothing for an unknown plan', async () => {
    for (const item of [{}, refunded]) {
      db.seed({ id: 'user_1', ...none })
      await reconcile(item)
      expect(db.rows).toHaveLength(0)
    }
  })

  it('leaves the plan of another user alone', async () => {
    const other = stripeRow({ userId: 'user_2' })
    db.seed({ id: 'user_1', ...none }, [other])

    await reconcile({ ...refunded, store: 'stripe', store_transaction_id: 'sub_1' })

    expect(db.rows).toEqual([other])
  })

  it('does not undo a newer event', async () => {
    db.seed({ id: 'user_1', ...paid }, [row({ lastEventAt: new Date(now + 1000) })])

    await reconcile(refunded)

    expect(db.users[0]).toMatchObject(paid)
    expect(db.rows[0]!.status).toBe('ACTIVE')
  })
})
