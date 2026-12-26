import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/admin/stats/llm/quotas.get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    $queryRaw: vi.fn(),
    partnerCampaignRedemption: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    getQuery: vi.fn((event: any) => event?.query || {})
  }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('GET /api/admin/stats/llm/quotas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-15T10:00:00.000Z'))
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
    prismaMock.partnerCampaignRedemption.findMany.mockResolvedValue([])
  })

  it('evaluates users against their effective tier and calendar day boundaries', async () => {
    prismaMock.$queryRaw.mockImplementation((strings: TemplateStringsArray, ...values: any[]) => {
      const ops = values.find((v) => Array.isArray(v)) as string[] | undefined
      if (!ops) return Promise.resolve([])

      // Contributor with raw FREE tier should be evaluated under PRO (limit 500), not FREE (limit 5)
      if (ops.includes('chat')) {
        return Promise.resolve([
          {
            userId: 'contrib-1',
            email: 'contrib@example.com',
            name: 'Contributor',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'CONTRIBUTOR',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'chat',
            used: 5
          },
          {
            userId: 'promo-1',
            email: 'promo@example.com',
            name: 'Promo User',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'chat',
            used: 4
          },
          {
            userId: 'free-1',
            email: 'free@example.com',
            name: 'Free User',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'chat',
            used: 4
          }
        ])
      }

      // Calendar-day operation: one event yesterday in UTC (should not count) and one today
      if (ops.includes('daily_checkin')) {
        return Promise.resolve([
          {
            userId: 'cal-yesterday',
            email: 'yesterday@example.com',
            name: 'Yesterday User',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'daily_checkin',
            createdAt: new Date('2026-04-14T23:30:00.000Z')
          },
          {
            userId: 'cal-today',
            email: 'today@example.com',
            name: 'Today User',
            subscriptionTier: 'FREE',
            subscriptionStatus: 'NONE',
            subscriptionPeriodEnd: null,
            trialEndsAt: null,
            timezone: 'UTC',
            operation: 'daily_checkin',
            createdAt: new Date('2026-04-15T01:00:00.000Z')
          }
        ])
      }

      return Promise.resolve([])
    })

    // promo-1 has an active SUPPORTER grant (chat limit 50), so 4 messages is not near limit
    prismaMock.partnerCampaignRedemption.findMany.mockResolvedValue([
      {
        userId: 'promo-1',
        grantedTier: 'SUPPORTER',
        endsAt: new Date('2026-05-01T00:00:00.000Z')
      }
    ])

    const res = await handler({ query: { all: 'false' } } as any)

    const freeChat = res.nearLimits.find((g: any) => g.tier === 'FREE' && g.operation === 'chat')
    expect(freeChat).toBeDefined()
    expect(freeChat!.users.map((u: any) => u.userId)).toEqual(['free-1'])

    const freeCheckin = res.nearLimits.find(
      (g: any) => g.tier === 'FREE' && g.operation === 'daily_checkin'
    )
    expect(freeCheckin).toBeDefined()
    expect(freeCheckin!.window).toBe('calendar day')
    expect(freeCheckin!.users.map((u: any) => u.userId)).toEqual(['cal-today'])

    vi.useRealTimers()
  })
})
