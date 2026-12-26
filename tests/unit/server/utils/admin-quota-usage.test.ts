import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  countUniqueNearLimitUsers,
  getAdminQuotaNearLimits
} from '../../../../server/utils/admin-quota-usage'

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    partnerCampaignRedemption: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('admin-quota-usage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.partnerCampaignRedemption.findMany.mockResolvedValue([])
  })

  it('batches queries per unique window, aggregates multi-operation quotas, and counts unique near-limit users', async () => {
    const now = new Date('2026-04-15T10:00:00.000Z')

    prismaMock.$queryRaw.mockImplementation((_strings: TemplateStringsArray, ...values: any[]) => {
      const ops = values.find((v) => Array.isArray(v)) as string[] | undefined
      if (!ops) return Promise.resolve([])

      if (ops.includes('generate_structured_workout')) {
        return Promise.resolve([
          {
            userId: 'u-1',
            email: 'u1@example.com',
            name: 'User 1',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'generate_structured_workout',
            used: 2
          },
          {
            userId: 'u-1',
            email: 'u1@example.com',
            name: 'User 1',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'adjust_structured_workout',
            used: 2
          }
        ])
      }

      if (ops.includes('chat')) {
        return Promise.resolve([
          {
            userId: 'u-1',
            email: 'u1@example.com',
            name: 'User 1',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'chat',
            used: 4
          },
          {
            userId: 'trial-1',
            email: 'trial@example.com',
            name: 'Trial User',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: new Date('2026-04-20T00:00:00.000Z'),
            timezone: 'UTC',
            operation: 'chat',
            used: 4
          }
        ])
      }

      return Promise.resolve([])
    })

    const groups = await getAdminQuotaNearLimits({ showAll: false, now })

    // 1 calendar query + 4 distinct rolling windows (4h, 24h, 7d, 30d)
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(5)

    const structGroup = groups.find(
      (g) => g.tier === 'FREE' && g.operation === 'generate_structured_workout'
    )
    expect(structGroup?.users).toEqual([
      { userId: 'u-1', email: 'u1@example.com', name: 'User 1', used: 4 }
    ])

    // u-1 appears in both chat and generate_structured_workout, counted once; trial-1 is SUPPORTER (limit 50)
    expect(countUniqueNearLimitUsers(groups)).toBe(1)
  })
})
