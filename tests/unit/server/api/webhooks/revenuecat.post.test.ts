import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { auditLogRepository } from '../../../../../server/utils/repositories/auditLogRepository'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getHeader', () => 'secret')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ revenueCatWebhookAuthorization: 'secret' })
}))
vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  const lifecycle = {
    create: vi.fn(async () => ({ id: 'claim_1' })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({}))
  }
  const user = { ...db.prisma.user, findFirst: vi.fn(async () => db.users[0]) }
  return { db, prisma: { ...db.prisma, user, subscriptionLifecycleEvent: lifecycle } }
})
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }
const { prisma } = dbModule as any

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

const refund = { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT' }
const stripeEvent = { store: 'STRIPE', original_transaction_id: 'sub_1' }

const deliver = async (event: Record<string, unknown>) => {
  const handler = (await import('../../../../../server/api/webhooks/revenuecat.post')).default
  return handler({
    body: {
      event: {
        id: 'evt_1',
        event_timestamp_ms: now,
        app_user_id: 'user_1',
        store: 'APP_STORE',
        product_id: 'retired',
        expiration_at_ms: future.getTime(),
        ...event
      }
    }
  } as any)
}

describe('RevenueCat events for a product without a mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.seed({ id: 'user_1', ...paid }, [row()])
  })

  it.each([
    ['store', row(), refund],
    ['Stripe', stripeRow(), { ...refund, ...stripeEvent }]
  ])('ends a refunded %s plan that is already recorded', async (_name, stored, event) => {
    db.seed({ id: 'user_1', ...paid }, [stored])

    await expect(deliver(event)).resolves.toEqual({ received: true, stale: false })

    expect(db.users[0]).toMatchObject(none)
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({ status: 'REVOKED', tier: 'PRO' })
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'REVENUECAT_PRODUCT_MAPPING_FAILED' })
    )
  })

  it.each([
    ['a renewal', { type: 'RENEWAL' }],
    ['a cancellation', { type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE' }]
  ])('keeps access and stays retryable after %s', async (_name, event) => {
    await expect(deliver(event)).rejects.toMatchObject({ statusCode: 422 })

    expect(db.users[0]).toMatchObject(paid)
    expect(db.rows[0]!.status).toBe('ACTIVE')
    expect(prisma.subscriptionLifecycleEvent.delete).toHaveBeenCalled()
  })

  it.each([
    ['nobody', []],
    ['another user', [stripeRow({ userId: 'user_2' })]]
  ])('rejects a refund of a plan recorded for %s', async (_name, rows) => {
    db.seed({ id: 'user_1', ...none }, rows)

    for (const event of [refund, { ...refund, ...stripeEvent }]) {
      await expect(deliver(event)).rejects.toMatchObject({ statusCode: 422 })
    }

    expect(db.rows).toEqual(rows)
  })

  it('does not undo a newer event', async () => {
    db.seed({ id: 'user_1', ...paid }, [row({ lastEventAt: new Date(now + 1000) })])

    await expect(deliver(refund)).resolves.toEqual({ received: true, stale: true })

    expect(db.users[0]).toMatchObject(paid)
  })
})
