import { describe, expect, it, vi } from 'vitest'

const { nutrition, workouts, queryRaw } = vi.hoisted(() => ({
  nutrition: vi.fn(async (): Promise<unknown[]> => []),
  workouts: vi.fn(),
  queryRaw: vi.fn(async (_query: { values: unknown[] }) => [])
}))

vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', () => ({ days: '3650' }))
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn,
  getQuery: () => ({ days: '3650' })
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@example.com' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: queryRaw,
    user: { findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC' })) }
  }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: nutrition }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: workouts }
}))

// The page sends 3650 for "All time", which is not ten years
describe('all time on the Performance page', () => {
  it('has no lower limit for nutrition scores', async () => {
    const handler = (await import('../../../../../server/api/scores/nutrition-trends.get'))
      .default as any
    await handler({})

    expect(nutrition).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ startDate: new Date(0) })
    )
  })

  it('has no lower limit for efficiency', async () => {
    const handler = (await import('../../../../../server/api/scores/efficiency-trends.get'))
      .default as any
    await handler({})

    expect(queryRaw.mock.calls[0]![0].values).toContainEqual(new Date(0))
  })

  it('reaches back to the first workout for workout scores', async () => {
    workouts.mockResolvedValue([{ id: 'w1', date: new Date('2012-06-10T18:00:00Z') }])
    const handler = (await import('../../../../../server/api/scores/workout-trends.get'))
      .default as any
    await handler({})

    expect(workouts.mock.calls[1]![1].startDate).toEqual(new Date('2012-06-10T00:00:00Z'))
  })
})
