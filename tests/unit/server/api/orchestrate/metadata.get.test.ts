import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ days: [] as string[] }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1', email: 'a@example.test' } })
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'Pacific/Honolulu',
  getUserLocalDate: () => new Date('2026-12-31T00:00:00Z')
}))
vi.mock('../../../../../server/utils/db', () => {
  const empty = () =>
    new Proxy({}, { get: (_t, method) => async () => (method === 'findMany' ? [] : null) })
  const models: Record<string, unknown> = {
    user: { findUnique: async () => ({ id: 'user-1' }) },
    activityRecommendation: {
      findFirst: async ({ where: { date } }: any) => {
        const [from, to] = date instanceof Date ? [+date, +date] : [+date.gte, Infinity]
        const day = h.days.map((text) => new Date(text)).find((d) => +d >= from && +d <= to)
        return day ? { date: day } : null
      }
    }
  }
  return { prisma: new Proxy({}, { get: (_t, model: string) => models[model] ?? empty() }) }
})

it.each([
  ['2027-01-01', false],
  ['2026-12-31', true]
])('takes advice for %s for that of today: %s', async (day, isUpToDate) => {
  h.days = [day]
  const { default: handler } = await import('../../../../../server/api/orchestrate/metadata.get')
  const { metadata } = await (handler as any)({})
  expect(metadata['generate-daily-recommendations'].isUpToDate).toBe(isUpToDate)
})
