import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/admin/ai/logs.get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    llmUsage: {
      count: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn()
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

describe('GET /api/admin/ai/logs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
    prismaMock.llmUsage.count.mockResolvedValue(1)
    prismaMock.llmUsage.findMany.mockResolvedValue([])
    prismaMock.llmUsage.groupBy
      .mockResolvedValueOnce([{ operation: 'chat' }])
      .mockResolvedValueOnce([{ model: 'gemini-3-flash-preview' }])
  })

  it('searches metadata without scanning promptFull/responseFull and caches filter options across pages', async () => {
    const first = await handler({ query: { page: '1', search: 'timeout' } } as any)

    const countWhere = prismaMock.llmUsage.count.mock.calls[0]?.[0]?.where
    expect(countWhere.OR).toBeDefined()
    expect(countWhere.OR.some((clause: any) => 'promptFull' in clause)).toBe(false)
    expect(countWhere.OR.some((clause: any) => 'responseFull' in clause)).toBe(false)
    expect(countWhere.OR.some((clause: any) => 'errorMessage' in clause)).toBe(true)

    expect(first.filters).toEqual({
      operations: ['chat'],
      models: ['gemini-3-flash-preview']
    })
    expect(prismaMock.llmUsage.groupBy).toHaveBeenCalledTimes(2)

    // Second request (pagination click) reuses cached filter options without extra groupBy scans
    const second = await handler({ query: { page: '2' } } as any)
    expect(prismaMock.llmUsage.groupBy).toHaveBeenCalledTimes(2)
    expect(second.filters).toEqual(first.filters)
  })
})
