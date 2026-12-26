import { beforeEach, describe, expect, it, vi } from 'vitest'
import overviewHandler from '../../../../../server/api/admin/stats/llm/overview.get'
import cachingHandler from '../../../../../server/api/admin/stats/llm/caching.get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    $queryRaw: vi.fn(),
    llmUsage: {
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn()
    },
    user: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('GET /api/admin/stats/llm/overview and /caching', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('computes overview rollups in combined queries and batches top spender user lookups', async () => {
    prismaMock.llmUsage.aggregate.mockResolvedValue({
      _count: { id: 10 },
      _sum: {
        estimatedCost: 2.5,
        totalTokens: 1000,
        promptTokens: 700,
        completionTokens: 200,
        cachedTokens: 300,
        reasoningTokens: 100
      }
    })
    prismaMock.llmUsage.groupBy
      .mockResolvedValueOnce([
        {
          model: 'gemini-3-flash-preview',
          _count: { id: 10 },
          _sum: { estimatedCost: 2.5, totalTokens: 1000 }
        }
      ])
      .mockResolvedValueOnce([
        { operation: 'chat', _count: { id: 10 }, _sum: { estimatedCost: 2.5 } }
      ])
      .mockResolvedValueOnce([{ userId: 'u-1', _sum: { estimatedCost: 2.5 } }])
      .mockResolvedValueOnce([{ userId: 'u-1', _sum: { estimatedCost: 1.0 } }])
      .mockResolvedValueOnce([{ userId: 'u-2', _sum: { estimatedCost: 0.5 } }])
      .mockResolvedValueOnce([{ feedback: 'THUMBS_UP', _count: { id: 2 } }])

    prismaMock.llmUsage.findMany.mockResolvedValue([])
    prismaMock.user.findMany.mockResolvedValue([
      { id: 'u-1', name: 'Alice', email: 'alice@example.com' },
      { id: 'u-2', name: 'Bob', email: 'bob@example.com' }
    ])

    prismaMock.$queryRaw.mockImplementation((strings: TemplateStringsArray) => {
      const sql = strings.join('?')
      if (sql.includes('chat_requests')) {
        return Promise.resolve([
          {
            date: '2026-04-14',
            cost: 1.5,
            requests: BigInt(6),
            users: BigInt(2),
            chat_requests: BigInt(4),
            chat_users: BigInt(2),
            prompt: BigInt(500),
            cached: BigInt(200),
            feedback_count: BigInt(1)
          },
          {
            date: '2026-04-15',
            cost: 1.0,
            requests: BigInt(4),
            users: BigInt(0),
            chat_requests: BigInt(0),
            chat_users: BigInt(0),
            prompt: BigInt(200),
            cached: BigInt(250),
            feedback_count: BigInt(0)
          }
        ])
      }
      if (sql.includes('GROUP BY DATE("createdAt"), model')) {
        return Promise.resolve([
          {
            date: '2026-04-14',
            model: 'gemini-3-flash-preview',
            cost: 1.5,
            users: BigInt(2),
            cached: BigInt(200),
            tokens: BigInt(600)
          }
        ])
      }
      if (sql.includes('GROUP BY DATE("createdAt"), operation')) {
        return Promise.resolve([
          {
            date: '2026-04-14',
            operation: 'chat',
            count: BigInt(4),
            tokens: BigInt(500),
            failures: BigInt(1)
          },
          {
            date: '2026-04-15',
            operation: 'chat',
            count: BigInt(2),
            tokens: BigInt(100),
            failures: BigInt(0)
          }
        ])
      }
      if (sql.includes('DATE_TRUNC')) {
        return Promise.resolve([
          {
            hour: '2026-04-15T09:00:00.000Z',
            model: 'gemini-3-flash-preview',
            prompt: BigInt(300),
            cached: BigInt(100),
            cost: 0.5
          }
        ])
      }
      return Promise.resolve([])
    })

    const res = await overviewHandler({} as any)

    expect(prismaMock.user.findMany).toHaveBeenCalledTimes(1)
    expect(res.topSpenders[0]).toEqual({
      userId: 'u-1',
      name: 'Alice',
      email: 'alice@example.com',
      cost: 2.5
    })
    expect(res.dailyChatRequests).toEqual([{ date: '2026-04-14', count: 4, userCount: 2 }])
    expect(res.dailyTotalUsers).toEqual([{ date: '2026-04-14', count: 2 }])
    expect(res.feedback.history).toEqual([{ date: '2026-04-14', count: 1 }])
    expect(res.dailyFailuresByOperation).toEqual([
      { date: '2026-04-14', operation: 'chat', count: 1 }
    ])
    expect(res.dailyTokenBreakdown[1]).toEqual({
      date: '2026-04-15',
      prompt: 200,
      cached: 250,
      uncached: 0
    })
  })

  it('serves lightweight caching stats without querying ChatMessage', async () => {
    prismaMock.llmUsage.aggregate.mockResolvedValue({
      _sum: { promptTokens: 1000, cachedTokens: 400 }
    })
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ date: '2026-04-15', prompt: BigInt(1000), cached: BigInt(400) }])
      .mockResolvedValueOnce([
        { date: '2026-04-15', model: 'gemini-3-flash-preview', cached: BigInt(400) }
      ])
      .mockResolvedValueOnce([
        {
          hour: '2026-04-15T09:00:00.000Z',
          model: 'gemini-3-flash-preview',
          prompt: BigInt(500),
          cached: BigInt(200),
          cost: 0.2
        }
      ])

    const res = await cachingHandler({} as any)

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(3)
    expect(res.totals.tokens).toEqual({ prompt: 1000, cached: 400 })
    expect(res.dailyTokenBreakdown).toEqual([
      { date: '2026-04-15', prompt: 1000, cached: 400, uncached: 600 }
    ])
    expect(res.dailyCachedTokensByModel).toEqual([
      { date: '2026-04-15', model: 'gemini-3-flash-preview', count: 400 }
    ])
  })
})
