import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), usage: vi.fn() }))

vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getQuery: () => ({ days: '7', groupBy: 'date' })
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { email: 'me@example.com' } })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: mocks.findUnique }, llmUsage: { findMany: mocks.usage } }
}))

describe('AI usage per day', () => {
  beforeEach(() => vi.stubGlobal('defineRouteMeta', vi.fn()))
  afterEach(() => vi.unstubAllGlobals())

  it("groups calls by the user's local day", async () => {
    mocks.findUnique.mockResolvedValue({ id: 'me', timezone: 'America/Los_Angeles' })
    mocks.usage.mockResolvedValue([
      { createdAt: new Date('2026-07-21T03:00:00Z'), retryCount: 0, totalTokens: 5 },
      { createdAt: new Date('2026-07-20T18:00:00Z'), retryCount: 0, totalTokens: 7 }
    ])

    const { default: handler } = await import('../../../../../server/api/analytics/llm-usage.get')
    const result = await (handler as any)({})

    expect(result.groupedData).toEqual([
      expect.objectContaining({ date: '2026-07-20', calls: 2, tokens: 12 })
    ])
  })
})
