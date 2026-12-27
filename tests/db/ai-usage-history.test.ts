import { afterEach, expect, it, vi } from 'vitest'

const userId = 'ai-usage-history-user'
let query: Record<string, string> = {}
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn,
  getQuery: () => query
}))
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { email: 'ai-usage-history-user@example.com' } })
}))

const { prisma } = await import('../../server/utils/db')
const history = (await import('../../server/api/analytics/llm-usage/history.get')).default as any

afterEach(async () => {
  await prisma.llmUsage.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('searches and orders the whole history before cutting it into pages', async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })
  const call = (day: number, operation: string, totalTokens: number | null) => ({
    userId,
    operation,
    totalTokens,
    provider: 'gemini',
    model: 'gemini-flash',
    success: true,
    createdAt: new Date(Date.UTC(2026, 6, day))
  })
  await prisma.llmUsage.createMany({
    data: [call(1, 'daily_checkin', 900), call(2, 'chat', null), call(3, 'chat', 10)]
  })
  const read = async (params: Record<string, string>) => {
    query = { pageSize: '1', ...params }
    const { items, pagination } = await history({})
    return [items.map((item: any) => item.tokens), pagination.total]
  }

  expect(await read({})).toEqual([[10], 3])
  expect(await read({ search: 'Daily Checkin' })).toEqual([[900], 1])
  // Neither is a wildcard
  expect(await read({ search: '%' })).toEqual([[], 0])
  expect(await read({ search: 'c_at' })).toEqual([[], 0])
  expect(await read({ page: '99999999999999999999' })).toEqual([[], 3])
  expect(await read({ sortBy: 'tokens', sortDir: 'desc' })).toEqual([[900], 3])
  // Calls without a count come last in either direction
  expect(await read({ sortBy: 'tokens', sortDir: 'asc', page: '3' })).toEqual([[null], 3])
})
