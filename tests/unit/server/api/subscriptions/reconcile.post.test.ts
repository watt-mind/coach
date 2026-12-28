import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({
    revenueCatSecretApiKey: 'rc_key',
    stripeSecretKey: 'sk_test',
    subscriptionProProductIds: 'pro_store',
    subscriptionSupporterProductIds: 'supporter_store'
  })
}))
vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user_1' }))
}))
vi.mock('../../../../../server/utils/audit', () => ({ withActingAdmin: vi.fn() }))
vi.mock('../../../../../server/utils/partner-campaigns', () => ({
  getActivePromotionalGrant: vi.fn(async () => null)
}))
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const future = new Date(Date.now() + 30 * 86_400_000)
const paid = {
  subscriptionTier: 'SUPPORTER',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const listed = (item = {}) => ({ store: 'app_store', expires_date: future.toISOString(), ...item })

const reconcile = async (subscriptions: Record<string, object>) => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({ subscriber: { subscriptions } }))
  )
  const handler = (await import('../../../../../server/api/subscriptions/reconcile.post')).default
  return handler({} as any)
}

describe('POST /api/subscriptions/reconcile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.seed({ id: 'user_1', ...paid }, [
      {
        provider: 'APPLE',
        externalId: 'user_1:APPLE:supporter_store',
        productId: 'supporter_store',
        tier: 'SUPPORTER',
        status: 'ACTIVE',
        entitlementEnd: future
      }
    ])
  })

  it('keeps a plan when RevenueCat knows no subscription, as with another project', async () => {
    await expect(reconcile({})).resolves.toMatchObject({ tier: 'SUPPORTER' })

    expect(db.users[0]).toMatchObject(paid)
    expect(db.rows[0]!.status).toBe('ACTIVE')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('user_1'))
  })

  it('still stores a new purchase next to a plan that is not listed', async () => {
    await expect(reconcile({ pro_store: listed() })).resolves.toMatchObject({ tier: 'PRO' })

    expect(db.users[0]).toMatchObject({ ...paid, subscriptionTier: 'PRO' })
  })

  it('ends a plan that RevenueCat lists as refunded', async () => {
    await reconcile({ supporter_store: listed({ refunded_at: new Date().toISOString() }) })

    expect(db.users[0]).toMatchObject(none)
  })

  it('keeps an active paid plan without Stripe ids during RevenueCat reconcile', async () => {
    db.seed({
      id: 'user_1',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      subscriptionPeriodEnd: future
    })

    await expect(reconcile({ supporter_store: listed() })).resolves.toMatchObject({
      tier: 'PRO',
      acquisitionSuppressed: true
    })

    expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
  })

  it('rejects reconcile and subscriptions/me while acting as an athlete and keeps normal /me shape', async () => {
    const reconcileHandler = (
      await import('../../../../../server/api/subscriptions/reconcile.post')
    ).default
    const meHandler = (await import('../../../../../server/api/subscriptions/me.get')).default
    const coachingEvent = { context: { session: { user: { id: 'user_1', isCoaching: true } } } }

    await expect(reconcileHandler(coachingEvent as any)).rejects.toMatchObject({ statusCode: 403 })
    await expect(meHandler(coachingEvent as any)).rejects.toMatchObject({ statusCode: 403 })

    await expect(meHandler({ context: {} } as any)).resolves.toMatchObject({
      tier: 'SUPPORTER',
      hasCollision: false,
      acquisitionSuppressed: true,
      subscriptions: expect.any(Array)
    })
  })
})
