import { expect, vi, it, beforeEach } from 'vitest'
const mocks = vi.hoisted(() => ({
  workouts: vi.fn(),
  nutrition: vi.fn(),
  usage: vi.fn(),
  streams: vi.fn()
}))
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../server/utils/coaching', () => ({ getEffectiveUserId: async () => 'athlete' }))
vi.mock('../../../../server/utils/db', () => ({ prisma: { llmUsage: { findMany: mocks.usage } } }))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: mocks.nutrition }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findManyByWorkoutIds: mocks.streams }
}))
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('getQuery', (e: any) => e.query)
  vi.stubGlobal('prisma', { llmUsage: { findMany: mocks.usage } })
  vi.stubGlobal('workoutRepository', { getForUser: mocks.workouts })
  mocks.usage.mockResolvedValue([])
  mocks.streams.mockResolvedValue(new Map())
})
it('keeps stream references and analysis lookups on the default workout list only', async () => {
  const handler = (await import('../../../../server/api/workouts/index.get')).default
  mocks.workouts.mockResolvedValue([{ id: 'one' }])
  await handler({ query: { compact: 'true' } } as any)
  expect(mocks.workouts.mock.calls[0]![1].select).not.toHaveProperty('summaryPolyline')
  expect(mocks.streams).not.toHaveBeenCalled()
  expect(mocks.usage).not.toHaveBeenCalled()
  const full = await handler({ query: {} } as any)
  expect(full[0]).toHaveProperty('streams')
  expect(mocks.streams).toHaveBeenCalledOnce()
  expect(mocks.usage).toHaveBeenCalledOnce()
})
it('retains canonical targets without transmitting the plan or selecting meals', async () => {
  const handler = (await import('../../../../server/api/nutrition/index.get')).default
  mocks.nutrition.mockResolvedValue([
    {
      id: 'one',
      date: new Date(),
      caloriesGoal: 12,
      fuelingPlan: { dailyTotals: { calories: 2300 } }
    }
  ])
  const slim = await handler({ query: { compact: 'true' } } as any)
  expect(slim.nutrition[0]).toMatchObject({ caloriesGoal: 2300 })
  expect(slim.nutrition[0]).not.toHaveProperty('fuelingPlan')
  expect(mocks.nutrition.mock.calls[0]![1].select).not.toHaveProperty('breakfast')
  expect(mocks.usage).not.toHaveBeenCalled()
  const full = await handler({ query: {} } as any)
  expect(full.nutrition[0]).toHaveProperty('fuelingPlan')
  expect(mocks.nutrition.mock.calls[1]![1].select.breakfast).toBe(true)
  expect(mocks.usage).toHaveBeenCalledOnce()
})
