import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import {
  reconcileExpiredStorePlans,
  revenueCatConfigFromEnv
} from '../../../../server/utils/expired-store-plans'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

const fetchSubscriber = vi.hoisted(() => vi.fn())

// As in the worker: no runtime config, and no `$fetch` or `createError`.
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => {
    throw new Error('No runtime config in the worker')
  }
}))
vi.mock('ofetch', () => ({ ofetch: fetchSubscriber }))
vi.mock('../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../mocks/subscription-db')
  const db = createSubscriptionDb()
  const findMany = vi.fn(async () => db.users.map(({ id }) => ({ id })))
  return { db, prisma: { ...db.prisma, user: { ...db.prisma.user, findMany } } }
})
vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db, prisma } = dbModule as any as {
  db: ReturnType<typeof createSubscriptionDb>
  prisma: any
}

const DAY = 86_400_000
const ended = new Date(Date.now() - 3 * DAY)
const future = new Date(Date.now() + 27 * DAY)
const active = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: ended
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }

const seed = (productId = 'pro_store') =>
  db.seed({ id: 'user_1', ...active }, [
    {
      provider: 'APPLE',
      externalId: `user_1:APPLE:${productId}`,
      productId,
      tier: 'PRO',
      status: 'ACTIVE',
      entitlementEnd: ended
    }
  ])
const revenueCatShows = (expires: Date, productId = 'pro_store') =>
  fetchSubscriber.mockResolvedValue({
    subscriber: {
      subscriptions: { [productId]: { store: 'app_store', expires_date: expires.toISOString() } }
    }
  })
const run = () => reconcileExpiredStorePlans(revenueCatConfigFromEnv())

describe('store plans that are active past their end', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.stubGlobal('$fetch', undefined)
    vi.stubEnv('REVENUECAT_SECRET_API_KEY', 'rc_key')
    vi.stubEnv('SUBSCRIPTION_PRO_PRODUCT_IDS', 'pro_store')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    seed()
  })

  it('are looked for a day after the end only', async () => {
    fetchSubscriber.mockRejectedValue(new Error('unavailable'))
    await run()

    const { where } = prisma.user.findMany.mock.calls[0][0]
    const { some } = where.providerSubscriptions
    expect(where.subscriptionStatus).toBe('ACTIVE')
    expect(some).toMatchObject({ provider: { in: ['APPLE', 'GOOGLE'] }, status: 'ACTIVE' })
    for (const { lt } of [where.subscriptionPeriodEnd, some.entitlementEnd]) {
      expect(Date.now() - lt.getTime()).toBeGreaterThanOrEqual(DAY)
    }
  })

  it('end when RevenueCat confirms it', async () => {
    revenueCatShows(ended)

    await expect(run()).resolves.toEqual({ checked: 1, failed: 0 })
    expect(db.users[0]).toMatchObject(none)
  })

  it('get their new end when they were renewed', async () => {
    revenueCatShows(future)
    await run()

    expect(db.users[0]).toMatchObject({ ...active, subscriptionPeriodEnd: future })
  })

  it('stay when RevenueCat cannot be read', async () => {
    fetchSubscriber.mockRejectedValue(new Error('unavailable'))

    await expect(run()).resolves.toEqual({ checked: 1, failed: 1 })
    expect(db.users[0]).toMatchObject(active)
  })

  it('stay when RevenueCat knows no subscription, as with the key of another project', async () => {
    fetchSubscriber.mockResolvedValue({ subscriber: { subscriptions: {} } })

    await expect(run()).resolves.toEqual({ checked: 1, failed: 1 })

    expect(db.users[0]).toMatchObject(active)
    expect(db.rows[0]).toMatchObject({ status: 'ACTIVE', entitlementEnd: ended })
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('user_1'))
  })

  it('stay when RevenueCat only lists another plan that ended', async () => {
    vi.stubEnv('SUBSCRIPTION_PRO_PRODUCT_IDS', 'pro_store,pro_other')
    revenueCatShows(ended, 'pro_other')

    await expect(run()).resolves.toEqual({ checked: 1, failed: 1 })
    expect(db.users[0]).toMatchObject(active)
  })

  it('end when RevenueCat lists a refund', async () => {
    fetchSubscriber.mockResolvedValue({
      subscriber: {
        subscriptions: {
          pro_store: {
            store: 'app_store',
            expires_date: future.toISOString(),
            refunded_at: ended.toISOString()
          }
        }
      }
    })

    await expect(run()).resolves.toEqual({ checked: 1, failed: 0 })
    expect(db.users[0]).toMatchObject(none)
  })

  it.each([
    ['REVENUECAT_SECRET_API_KEY', 'revenueCatSecretApiKey'],
    ['REVENUECAT_API_BASE_URL', 'revenueCatApiBaseUrl'],
    ['REVENUECAT_ACCEPT_SANDBOX', 'revenueCatAcceptSandbox']
  ] as const)('take %s by its plain name or the one Nuxt uses', (name, key) => {
    vi.stubEnv(name, 'plain')
    expect(revenueCatConfigFromEnv()[key]).toBe('plain')

    vi.stubEnv(`NUXT_${name.replace('REVENUECAT', 'REVENUE_CAT')}`, 'nuxt')
    expect(revenueCatConfigFromEnv()[key]).toBe('nuxt')
  })

  it('stay when the product has no mapping', async () => {
    seed('unmapped')
    revenueCatShows(ended, 'unmapped')
    await run()

    expect(db.users[0]).toMatchObject(active)
  })
})
