import { expect, it, vi } from 'vitest'

const findFirst = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  return vi.fn()
})

vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'u1' })
}))
vi.mock('../../../../server/utils/db', () => ({ prisma: { weeklyTrainingPlan: { findFirst } } }))
vi.mock('../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'UTC'
}))

it('returns the week that covers today when it starts after Monday', async () => {
  // Thursday of a week that runs from Wednesday to Tuesday
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  const week = { id: 'wed', weekStartDate: new Date('2026-12-23T00:00:00Z') }
  findFirst.mockImplementation(async ({ where }: any) =>
    where.weekStartDate?.lte >= week.weekStartDate ? week : null
  )
  const { default: handler } = await import('../../../../server/api/plans/current.get')

  const result = await (handler as any)({})
  vi.useRealTimers()

  expect(result.plan).toBe(week)
})
