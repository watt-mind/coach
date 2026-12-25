import { beforeEach, describe, expect, it, vi } from 'vitest'

const { nutrition, workouts } = vi.hoisted(() => ({
  nutrition: vi.fn(async () => []),
  workouts: vi.fn(async () => [])
}))

vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn,
  getQuery: () => ({ days: '7' })
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', () => ({ days: '7' }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@example.com' } }))
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'Pacific/Honolulu' }))
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: nutrition }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: workouts, count: vi.fn(async () => 0) }
}))

describe('a seven-day period', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // 25 December in Honolulu
    vi.setSystemTime(new Date('2026-12-25T20:00:00Z'))
    return () => vi.useRealTimers()
  })

  it('covers seven nutrition days, today included', async () => {
    const handler = (await import('../../../../../server/api/scores/nutrition-trends.get'))
      .default as any
    await handler({})

    expect(nutrition).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startDate: new Date('2026-12-19T00:00:00Z'),
        endDate: new Date('2026-12-25T00:00:00Z')
      })
    )
  })

  it.each([
    ['activity highlights', () => import('../../../../../server/api/activity/highlights.get')],
    ['efficiency trends', () => import('../../../../../server/api/scores/efficiency-trends.get')]
  ])("starts %s at the athlete's midnight six days ago", async (_, load) => {
    workouts.mockClear()
    const handler = (await load()).default as any
    await handler({})

    expect(workouts).toHaveBeenNthCalledWith(
      1,
      'user-1',
      expect.objectContaining({ startDate: new Date('2026-12-19T10:00:00Z') })
    )
  })
})
