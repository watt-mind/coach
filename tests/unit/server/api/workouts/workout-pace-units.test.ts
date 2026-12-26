import { beforeEach, describe, expect, it, vi } from 'vitest'

// No body measurements: the profile weight is the current one
vi.mock('../../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context?.params?.[key])
vi.stubGlobal('getQuery', (event: any) => event.context?.query ?? {})

const { requireAuth } = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.stubGlobal('prisma', {
  workout: { findFirst: vi.fn() },
  llmUsage: { findFirst: vi.fn(async () => null) }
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
  requireAuth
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
    requireAuth.mockResolvedValue({ id: 'user-1', distanceUnits, dashboardSettings: null })

    const mod = await import('../../../../../server/api/workouts/[id].get')
    const result = await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(result.streams.lapSplits).toEqual([{ lap: 1, pace, paceSeconds: 300 }])
  })
})
