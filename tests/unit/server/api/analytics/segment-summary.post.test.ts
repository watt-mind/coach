import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/analytics/workout-explorer/summary.post'

const body = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async () => body.value)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
  return { value: {} as any }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/analyticsScope', () => ({
  assertSingleWorkoutAccess: vi.fn(async () => 'w1'),
  getAccessibleWorkout: vi.fn(async () => ({ id: 'w1', type: 'Ride' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findUnique: vi.fn(async () => ({ userId: 'user-1', type: 'Ride' })),
      findFirst: vi.fn(async () => ({ id: 'w1', type: 'Ride' }))
    },
    user: { findUnique: vi.fn(async () => null) }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => {
  const streams = { time: [0, 10, 20], distance: [0, 50, 100], watts: [100, 200, 300] }
  return {
    workoutStreamRepository: { findByWorkoutId: vi.fn(async () => streams) },
    attachStreamToWorkout: vi.fn(async (workout: any) => ({ ...workout, streams }))
  }
})
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async () => null),
    getDefault: vi.fn(async () => null)
  }
}))

vi.mock('../../../../../server/utils/workout-ftp', () => ({
  findWorkoutFtp: vi.fn(async () => null)
}))

const summarize = (extra: Record<string, unknown>) => {
  body.value = { analysis: { type: 'single_workout', mode: 'summary', workoutId: 'w1' }, ...extra }
  return (handler as any)({})
}

describe('workout explorer summary of an empty selection', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['elapsed_time', 30, 40],
    ['distance', 200, 300],
    ['percent_complete', 110, 120]
  ])('returns empty metrics for %s %i-%i', async (alignment, start, end) => {
    const result = await summarize({
      metrics: [{ field: 'averageWatts' }, { field: 'durationSec' }],
      range: { start, end, alignment }
    })

    expect(result.datasets.map((dataset: any) => dataset.data)).toEqual([[null], [0]])
  })

  it('does not run an advanced summary over the whole workout', async () => {
    const result = await summarize({
      summaryType: 'advanced',
      advancedMode: 'coasting_breakdown',
      range: { start: 30, end: 40, alignment: 'elapsed_time' }
    })

    expect(result.datasets).toEqual([])
  })

  it('limits the mean maximal power curve to the selected range', async () => {
    const whole = await summarize({ summaryType: 'advanced', advancedMode: 'mmp_curve' })
    const part = await summarize({
      summaryType: 'advanced',
      advancedMode: 'mmp_curve',
      range: { start: 0, end: 10, alignment: 'elapsed_time' }
    })

    expect(whole.datasets[0].data[0]).toEqual({ x: 5, y: 300 })
    expect(part.datasets[0].data[0]).toEqual({ x: 5, y: 200 })
  })

  it('still summarizes a range that partly overlaps', async () => {
    const result = await summarize({
      metrics: [{ field: 'averageWatts' }],
      range: { start: 5, end: 90, alignment: 'elapsed_time' }
    })

    // 5 s at 200 W, then 10 s at 300 W
    expect(result.datasets[0].data).toEqual([expect.closeTo(266.67)])
  })
})
