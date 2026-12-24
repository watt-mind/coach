import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../server/utils/db'
import {
  recomputeCanonicalSubscription,
  upsertProviderSubscription
} from '../../../../server/utils/provider-subscriptions'
import { auditLogRepository } from '../../../../server/utils/repositories/auditLogRepository'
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
const T0 = new Date(Date.now() - 3 * DAY)
const T1 = new Date(Date.now() - 2 * DAY)
const T2 = new Date(Date.now() - DAY)

const row = (overrides = {}) => ({
  provider: 'APPLE',
  externalId: 'user_1:APPLE:pro',
  productId: 'pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: future,
  lastEventAt: T0,
  ...overrides
})
const send = (overrides = {}) =>
  upsertProviderSubscription({ userId: 'user_1', ...row(), ...overrides } as any)
const refund = () => send({ status: 'REVOKED', lastEventAt: T2 })
const renewal = () => send({ lastEventAt: T1 })

const user = {
  id: 'user_1',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }

describe('concurrent provider events of one user', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.writes.length = 0
  })

  it.each([
    ['refund first', [refund, renewal]],
    ['renewal first', [renewal, refund]]
  ])('keeps a refund over an older renewal, %s', async (_name, events) => {
    for (const rows of [[row()], []]) {
      db.seed(user, rows)

      await Promise.all(events.map((deliver) => deliver()))

      expect(db.rows).toHaveLength(1)
      expect(db.rows[0]).toMatchObject({ status: 'REVOKED', lastEventAt: T2 })
      expect(db.users[0]).toMatchObject(none)
    }
  })

  it('does not store an outdated projection', async () => {
    db.seed(user, [row()])
    const outdated = [{ userId: 'user_1', ...row() }]
    // This recompute reads its rows, then stalls until the refund had every chance to finish.
    db.prisma.providerSubscription.findMany.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return outdated
    })

    await Promise.all([recomputeCanonicalSubscription('user_1'), refund()])

    expect(db.users[0]).toMatchObject(none)
  })

  it('writes the row and the plan in one transaction', async () => {
    db.seed(user, [row()])

    await refund()
    await send({ provider: 'STRIPE', externalId: 'sub_1' })

    expect(db.writes).toEqual([
      'tx:providerSubscription.upsert',
      'tx:user.update',
      'tx:providerSubscription.upsert',
      'tx:providerSubscription.updateMany',
      'tx:providerSubscription.updateMany',
      'tx:user.update'
    ])
  })

  it('undoes the row change when the recompute fails', async () => {
    db.seed(user, [row()])
    db.prisma.user.update.mockRejectedValueOnce(new Error('Database unavailable'))

    await expect(refund()).rejects.toThrow('Database unavailable')

    expect(db.rows[0]).toMatchObject({ status: 'ACTIVE', lastEventAt: T0 })
    await refund()
    expect(db.users[0]).toMatchObject(none)
  })

  it.each([
    ['the same time', { lastEventAt: T2 }],
    ['no time', { lastEventAt: undefined }]
  ])('still applies an event with %s', async (_name, overrides) => {
    db.seed(user, [row({ lastEventAt: T2 })])

    await expect(send({ status: 'EXPIRED', ...overrides })).resolves.toMatchObject({ stale: false })

    expect(db.rows[0]!.status).toBe('EXPIRED')
  })

  it('leaves a contributor alone and logs a collision after the transaction', async () => {
    const contributor = { ...user, subscriptionStatus: 'CONTRIBUTOR', subscriptionPeriodEnd: null }
    db.seed(contributor, [row({ provider: 'GOOGLE', externalId: 'g' })])
    const settled = vi.fn()
    const transaction = db.prisma.$transaction.getMockImplementation()!
    db.prisma.$transaction.mockImplementationOnce(async (run) => {
      const result = await transaction(run)
      settled()
      return result
    })

    await send()

    expect(db.users[0]).toMatchObject(contributor)
    expect(auditLogRepository.log).toHaveBeenCalledTimes(1)
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SUBSCRIPTION_PROVIDER_COLLISION', userId: 'user_1' })
    )
    expect(settled.mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(auditLogRepository.log).mock.invocationCallOrder[0]!
    )
  })
})
