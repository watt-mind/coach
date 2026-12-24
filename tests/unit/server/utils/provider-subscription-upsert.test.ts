import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import {
  ensureLegacyStripeSubscription,
  upsertProviderSubscription
} from '../../../../server/utils/provider-subscriptions'
import type { createSubscriptionDb } from '../../mocks/subscription-db'

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({}) }))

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
const future = new Date(Date.now() + 30 * DAY)
const T1 = new Date(Date.now() - 2 * DAY)
const T2 = new Date(Date.now() - DAY)

const row = (externalId: string, overrides = {}) => ({
  provider: 'STRIPE',
  externalId,
  productId: 'prod_pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: future,
  lastEventAt: T1,
  ...overrides
})
const event = (overrides = {}) =>
  ({
    userId: 'user_1',
    ...row('sub_old', { tier: 'SUPPORTER', lastEventAt: T2 }),
    ...overrides
  }) as any

const paid = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const user = { id: 'user_1', stripeSubscriptionId: 'sub_new', ...paid }
const composite = 'user_1:STRIPE:prod_pro'
const statuses = () => Object.fromEntries(db.rows.map((item) => [item.externalId, item.status]))

describe('upsertProviderSubscription with several Stripe rows', () => {
  beforeEach(() => vi.clearAllMocks())

  it('writes nothing for a stale event', async () => {
    db.seed(user, [
      row('sub_old', { tier: 'SUPPORTER', lastEventAt: T2 }),
      row('sub_new'),
      row(composite)
    ])
    const before = structuredClone({ users: db.users, rows: db.rows })

    const { stale } = await upsertProviderSubscription(event({ lastEventAt: T1 }))

    expect(stale).toBe(true)
    expect({ users: db.users, rows: db.rows }).toEqual(before)
    expect(db.prisma.user.update).not.toHaveBeenCalled()
  })

  it.each([
    ['deletion', { status: 'EXPIRED', entitlementEnd: T2 }, 'EXPIRED'],
    ['update', {}, 'ACTIVE']
  ])('keeps the replacement after a current %s', async (_name, overrides, status) => {
    db.seed(user, [row('sub_old', { tier: 'SUPPORTER' }), row('sub_new')])

    await upsertProviderSubscription(event(overrides))

    expect(statuses()).toEqual({ sub_old: status, sub_new: 'ACTIVE' })
    expect(db.users[0]).toMatchObject(paid)
  })

  it('expires a composite row but no store rows', async () => {
    db.seed(user, [
      row(composite),
      row('user_1:APPLE:a', { provider: 'APPLE' }),
      row('user_1:GOOGLE:g', { provider: 'GOOGLE' })
    ])

    await upsertProviderSubscription(event({ externalId: 'sub_new' }))

    expect(statuses()).toEqual({
      [composite]: 'EXPIRED',
      'user_1:APPLE:a': 'ACTIVE',
      'user_1:GOOGLE:g': 'ACTIVE',
      sub_new: 'ACTIVE'
    })
  })

  it('expires only the composite row in the legacy backfill', async () => {
    db.seed(user, [row('sub_new'), row('sub_other'), row(composite)])

    await ensureLegacyStripeSubscription('user_1')

    expect(statuses()).toEqual({ sub_new: 'ACTIVE', sub_other: 'ACTIVE', [composite]: 'EXPIRED' })
  })
})
