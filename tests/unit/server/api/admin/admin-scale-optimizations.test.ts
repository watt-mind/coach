import { beforeEach, describe, expect, it, vi } from 'vitest'
import emailsListHandler from '../../../../../server/api/admin/emails/index.get'
import emailDetailHandler from '../../../../../server/api/admin/emails/[id].get'
import mcpStatsHandler from '../../../../../server/api/admin/mcp/stats.get'
import usersStatsHandler from '../../../../../server/api/admin/stats/users.get'
import llmUsersStatsHandler from '../../../../../server/api/admin/stats/llm/users.get'

const { getServerSessionMock, requireAdminMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  requireAdminMock: vi.fn(),
  prismaMock: {
    emailDelivery: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn()
    },
    mcpToolExecution: {
      count: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn()
    },
    oAuthApp: {
      count: vi.fn(),
      findMany: vi.fn()
    },
    integration: { groupBy: vi.fn() },
    shareToken: { groupBy: vi.fn() },
    workout: { groupBy: vi.fn() },
    user: { count: vi.fn(), groupBy: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    account: { groupBy: vi.fn() },
    llmUsage: { groupBy: vi.fn(), aggregate: vi.fn() },
    $queryRaw: vi.fn()
  }
}))

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) =>
    Object.assign(new Error(err.statusMessage || err.message), err)
  )
  vi.stubGlobal('getQuery', (event: any) => event?.query || {})
})

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    getQuery: vi.fn((event: any) => event?.query || {}),
    getRouterParam: vi.fn((event: any) => event?.params?.id)
  }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAdmin: requireAdminMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('Finding 44 admin query and payload optimizations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
    requireAdminMock.mockResolvedValue({ id: 'admin-1', isAdmin: true })
  })

  it('omits htmlBody and textBody from /api/admin/emails list and returns full body on [id]', async () => {
    prismaMock.emailDelivery.findMany.mockResolvedValue([
      { id: 'e1', subject: 'Hello', toEmail: 'a@example.com' }
    ])
    prismaMock.emailDelivery.count.mockResolvedValue(1)

    const listRes = await emailsListHandler({ query: { page: '1', limit: '20' } } as any)
    expect(listRes.deliveries).toHaveLength(1)
    const selectArg = prismaMock.emailDelivery.findMany.mock.calls[0]![0].select
    expect(selectArg).toBeDefined()
    expect(selectArg.htmlBody).toBeUndefined()
    expect(selectArg.textBody).toBeUndefined()

    prismaMock.emailDelivery.findUnique.mockResolvedValue({
      id: 'e1',
      htmlBody: '<p>Full HTML</p>',
      textBody: 'Full text'
    })
    const detailRes = await emailDetailHandler({ params: { id: 'e1' } } as any)
    expect(detailRes.htmlBody).toBe('<p>Full HTML</p>')
  })

  it('computes MCP latency percentiles in SQL without loading all duration rows', async () => {
    prismaMock.mcpToolExecution.count.mockResolvedValue(10)
    prismaMock.mcpToolExecution.groupBy.mockResolvedValue([])
    prismaMock.$queryRaw.mockResolvedValue([{ p50: 42, p95: 180 }])
    prismaMock.oAuthApp.count.mockResolvedValue(2)

    const res = await mcpStatsHandler({} as any)

    expect(prismaMock.mcpToolExecution.findMany).not.toHaveBeenCalled()
    expect(res.latencyMs).toEqual({ p50: 42, p95: 180 })
  })

  it('computes active 30d workout user count with SQL COUNT(DISTINCT) on /api/admin/stats/users', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([]) // dailyCheckinsByDayRaw
      .mockResolvedValueOnce([{ count: BigInt(4) }]) // recurringUsersCountRaw
      .mockResolvedValueOnce([{ count: BigInt(12) }]) // activeUsersCountRaw
      .mockResolvedValueOnce([]) // usersByDayRaw
      .mockResolvedValueOnce([]) // activeUsersByDayRaw
    prismaMock.integration.groupBy.mockResolvedValue([])
    prismaMock.shareToken.groupBy.mockResolvedValue([])
    prismaMock.user.count.mockResolvedValue(20)
    prismaMock.account.groupBy.mockResolvedValue([])
    prismaMock.user.groupBy.mockResolvedValue([])

    const res = await usersStatsHandler({} as any)

    expect(prismaMock.workout.groupBy).not.toHaveBeenCalled()
    expect(res.activity.activeLast30Days).toBe(12)
    expect(res.activity.inactiveUsers).toBe(8)
  })

  it('aggregates averages and cost buckets in SQL and batches top spender user lookup', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ total_cost: 4.5, user_count: BigInt(3) }]) // today
      .mockResolvedValueOnce([{ total_cost: 6.0, user_count: BigInt(2) }]) // yesterday
      .mockResolvedValueOnce([{ total_cost: 10.0, user_count: BigInt(5) }]) // thisWeek
      .mockResolvedValueOnce([{ total_cost: 8.0, user_count: BigInt(4) }]) // lastWeek
      .mockResolvedValueOnce([{ tier: 'PRO', total_cost: 6.0, active_users: BigInt(2) }]) // tierStats
      .mockResolvedValueOnce([
        {
          under_10c: BigInt(1),
          under_1d: BigInt(2),
          under_5d: BigInt(3),
          over_5d: BigInt(4)
        }
      ]) // buckets
      .mockResolvedValueOnce([]) // dailyActiveUsers
    prismaMock.llmUsage.groupBy.mockResolvedValue([
      { userId: 'u1', _sum: { estimatedCost: 5.5, totalTokens: 1000 } }
    ])
    prismaMock.user.findMany.mockResolvedValue([
      { id: 'u1', name: 'Alice', email: 'alice@example.com', subscriptionTier: 'PRO' }
    ])

    const res = await llmUsersStatsHandler({ query: { period: 'yesterday' } } as any)

    expect(prismaMock.llmUsage.aggregate).not.toHaveBeenCalled()
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled()
    expect(res.averages.yesterday).toEqual({ totalCost: 6, userCount: 2, avgCost: 3 })
    expect(res.costDistribution).toEqual({
      '<$0.10': 1,
      '$0.10-$1.00': 2,
      '$1.00-$5.00': 3,
      '>$5.00': 4
    })
    expect(res.topSpenders[0]).toMatchObject({
      id: 'u1',
      name: 'Alice',
      tier: 'PRO',
      totalCost: 5.5
    })
  })
})
