import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context?.params?.[key])
vi.stubGlobal('getQuery', (event: any) => event.context?.query ?? {})

const userFindUnique = vi.fn()

vi.stubGlobal('prisma', {
  workout: { findFirst: vi.fn() },
  llmUsage: { findFirst: vi.fn(async () => null) },
  user: { findUnique: userFindUnique }
})

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findByWorkoutId: vi.fn(async () => ({
      time: [0, 300],
      lapSplits: [{ lap: 1, pace: '5:00/km', paceSeconds: 300 }]
    }))
  }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => null) }
}))
vi.mock('../../../../../server/utils/workout-analysis-facts', () => ({
  buildWorkoutAnalysisFacts: vi.fn(() => null),
  buildWorkoutAnalysisFactsV2: vi.fn(() => null)
}))

const getById = vi.fn()
vi.stubGlobal('workoutRepository', { getById })

describe('GET /api/workouts/[id] lap pace units', () => {
  beforeEach(() => {
    const workout = { id: 'workout-1', userId: 'user-1', type: 'Run', date: new Date() }
    ;(globalThis as any).prisma.workout.findFirst.mockResolvedValue(workout)
    getById.mockResolvedValue(workout)
  })

  it.each([
    ['Miles', '8:03/mi'],
    ['Kilometers', '5:00/km']
  ])('gives stored lap paces in the unit of a %s athlete', async (distanceUnits, pace) => {
    // Answers only with what the query selects, like the database
    userFindUnique.mockImplementation(async ({ select }: any) =>
      select.distanceUnits ? { distanceUnits } : {}
    )

    const mod = await import('../../../../../server/api/workouts/[id].get')
    const result = await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(result.streams.lapSplits).toEqual([{ lap: 1, pace, paceSeconds: 300 }])
  })
})
