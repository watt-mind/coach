import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  findUnique: vi.fn(),
  findMany: vi.fn(),
  groupBy: vi.fn(),
  queryRaw: vi.fn()
}))

vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getQuery: () => mocks.query
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { email: 'me@example.com' } })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: mocks.findUnique },
    llmUsage: { findMany: mocks.findMany, groupBy: mocks.groupBy },
    $queryRaw: mocks.queryRaw
  }
}))

const usage = async (query: Record<string, string>) => {
  mocks.query = query
  const { default: handler } = await import('../../../../../server/api/analytics/llm-usage.get')
  return (handler as any)({})
}

const quarterHour = (instant: string) => new Date(instant).getTime() / 900_000

const totals = (
  operation: string,
  model: string,
  success: boolean,
  calls: number,
  durationMs: number
) => ({
  operation,
  model,
  success,
  _count: { _all: calls },
  _sum: {
    estimatedCost: 0.5,
    totalTokens: 10,
    promptTokens: 6,
    completionTokens: 4,
    durationMs,
    retryCount: 1
  }
})

describe('AI usage statistics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('defineRouteMeta', vi.fn())
    mocks.findUnique.mockResolvedValue({ id: 'me', timezone: 'America/Los_Angeles' })
    mocks.findMany.mockResolvedValue([])
    mocks.groupBy.mockResolvedValue([])
    mocks.queryRaw.mockResolvedValue([])
  })
  afterEach(() => vi.unstubAllGlobals())

  it("groups calls by the user's local day", async () => {
    mocks.queryRaw.mockResolvedValue([
      { quarterHour: quarterHour('2026-07-21T07:00:00Z'), calls: 1, cost: 0, tokens: 1 },
      { quarterHour: quarterHour('2026-07-21T03:00:00Z'), calls: 1, cost: 0, tokens: 5 },
      { quarterHour: quarterHour('2026-07-20T18:00:00Z'), calls: 1, cost: 0, tokens: 7 }
    ])

    const result = await usage({ days: '7', groupBy: 'date' })

    expect(result.groupedData).toEqual([
      { date: '2026-07-21', calls: 1, cost: 0, tokens: 1 },
      { date: '2026-07-20', calls: 2, cost: 0, tokens: 12 }
    ])
  })

  it('adds up the totals and groups the database returns', async () => {
    mocks.groupBy.mockResolvedValue([
      totals('chat', 'flash', true, 3, 300),
      totals('chat', 'pro', false, 1, 500),
      totals('report', 'pro', true, 1, 100)
    ])

    const result = await usage({})

    expect(result.summary).toEqual({
      totalCalls: 5,
      successfulCalls: 4,
      failedCalls: 1,
      successRate: 80,
      totalCost: 1.5,
      totalTokens: 30,
      totalPromptTokens: 18,
      totalCompletionTokens: 12,
      avgDuration: 180,
      totalRetries: 3,
      avgRetriesPerCall: 0.6
    })
    expect(result.groupedData).toEqual([
      { operation: 'chat', calls: 4, cost: 1, tokens: 20, avgDuration: 200 },
      { operation: 'report', calls: 1, cost: 0.5, tokens: 10, avgDuration: 100 }
    ])
    expect((await usage({ groupBy: 'model' })).groupedData).toEqual([
      { model: 'flash', calls: 3, cost: 0.5, tokens: 10 },
      { model: 'pro', calls: 2, cost: 1, tokens: 20 }
    ])
  })

  it('never reads prompt or response texts', async () => {
    await usage({})

    const [args] = mocks.findMany.mock.calls[0]!
    expect(args.take).toBe(50)
    expect(Object.keys(args.select).filter((key) => /Full|Preview/.test(key))).toEqual([])
  })

  it.each([
    [undefined, 30],
    ['soon', 30],
    ['-5', 30],
    ['90', 90],
    ['100000', 365]
  ])('reads days=%s as %i', async (days, expected) => {
    const result = await usage(days === undefined ? {} : { days })

    expect(result.dateRange.days).toBe(expected)
  })
})
