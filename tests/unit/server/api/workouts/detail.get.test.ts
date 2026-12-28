import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'

// No body measurements: the profile weight is the current one
vi.mock('../../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const { prismaMock, workoutRepositoryMock } = vi.hoisted(() => {
  const prismaObj = {
    workout: {
      findFirst: vi.fn()
    },
    llmUsage: {
      findFirst: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    }
  }
  const workoutRepoObj = {
    getById: vi.fn()
  }
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getQuery', () => ({}))
  vi.stubGlobal('getRouterParam', () => 'workout-1')
  vi.stubGlobal('createError', (err: any) => {
    const error = new Error(err.message)
    ;(error as any).statusCode = err.statusCode
    return error
  })
  vi.stubGlobal('prisma', prismaObj)
  vi.stubGlobal('workoutRepository', workoutRepoObj)
  return { prismaMock: prismaObj, workoutRepositoryMock: workoutRepoObj }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: prismaMock }))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({
    id: 'user-1',
    weight: 72,
    dashboardSettings: null,
    weightUnits: 'Kilograms',
    distanceUnits: 'Kilometers',
    language: 'en'
  })
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    updateMetadata: vi.fn(async () => {}),
    findByWorkoutId: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/workout-analysis-facts', () => ({
  buildWorkoutAnalysisFacts: vi.fn().mockReturnValue({ v1: true }),
  buildWorkoutAnalysisFactsV2: vi.fn().mockReturnValue({ v2: true })
}))

describe('GET /api/workouts/[id]', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('counts both channels in the current zones without blocking on persistence or writing on delegated reads', async () => {
    const handler = (await import('../../../../../server/api/workouts/[id].get')).default as any
    workoutRepositoryMock.getById.mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'Ride'
    })
    const read = vi.mocked(workoutStreamRepository.findByWorkoutId)
    read.mockResolvedValue({
      time: [0, 1, 2],
      heartrate: [0, 120, 160],
      watts: [100, 200, 200],
      hrZoneTimes: [2, 0],
      lapSplits: []
    } as any)
    const zones = [
      { min: 0, max: 150 },
      { min: 151, max: 250 }
    ]
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: zones,
      powerZones: zones
    } as any)
    const write = vi.mocked(workoutStreamRepository.updateMetadata)
    for (const user of [{ isCoaching: true }, { isImpersonating: true }]) {
      await handler({ context: { session: { user } } })
    }
    expect(write).not.toHaveBeenCalled()
    const pending = Promise.withResolvers<undefined>()
    write.mockReturnValueOnce(pending.promise)
    const expected = { hrZoneTimes: [1, 1], powerZoneTimes: [1, 2] }
    expect((await handler({})).streams).toMatchObject(expected)
    expect(write).toHaveBeenCalledWith('workout-1', expected)
    pending.resolve(undefined)
    write.mockRejectedValueOnce(new Error('write failed'))
    expect((await handler({})).streams).toMatchObject(expected)
    read.mockResolvedValue({
      time: [0, 1, 2],
      heartrate: [0, 120, 160],
      watts: [100, 200, 200],
      hrZoneTimes: [1, 1],
      powerZoneTimes: [3, 0]
    } as any)
    // The stored power times come from older zones.
    expect((await handler({})).streams.powerZoneTimes).toEqual([1, 2])
    expect(write).toHaveBeenLastCalledWith('workout-1', { powerZoneTimes: [1, 2] })
    expect(write).toHaveBeenCalledTimes(3)
  })
  it('parallelizes post-workout lookups and reuses user profile fields from requireAuth', async () => {
    const workoutDate = new Date('2026-12-20T09:00:00.000Z')
    workoutRepositoryMock.getById.mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'Ride',
      date: workoutDate,
      personalBests: [],
      plannedWorkout: null,
      autoLinkDisabledAt: null
    })
    prismaMock.llmUsage.findFirst.mockResolvedValue({
      id: 'llm-1',
      feedback: 'THUMBS_UP',
      feedbackText: 'Good'
    })
    prismaMock.workout.findFirst
      .mockResolvedValueOnce({ id: 'workout-prev' })
      .mockResolvedValueOnce({ id: 'workout-next' })
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: 280 } as any)
    vi.mocked(workoutStreamRepository.findByWorkoutId).mockResolvedValue({
      workoutId: 'workout-1',
      lapSplits: []
    } as any)

    const handler = (await import('../../../../../server/api/workouts/[id].get')).default as any
    const result = await handler({})

    expect(prismaMock.user.findUnique).not.toHaveBeenCalled()
    // Feedback must not go to a failed run
    expect(prismaMock.llmUsage.findFirst.mock.lastCall![0].where).toMatchObject({ success: true })
    expect(result).toMatchObject({
      id: 'workout-1',
      llmUsageId: 'llm-1',
      feedback: 'THUMBS_UP',
      feedbackText: 'Good',
      prevWorkoutId: 'workout-prev',
      nextWorkoutId: 'workout-next',
      analysisFacts: { v1: true },
      analysisFactsV2: { v2: true }
    })

    // Two activities with the same start are both reachable
    const [previous, next] = prismaMock.workout.findFirst.mock.calls.map(([query]) => query)
    expect(previous.where.OR).toContainEqual({ date: workoutDate, id: { lt: 'workout-1' } })
    expect(next.where.OR).toContainEqual({ date: workoutDate, id: { gt: 'workout-1' } })
  })

  it("searches the athlete's local day for a date", async () => {
    vi.stubGlobal('getRouterParam', () => '2026-06-15')
    prismaMock.user.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
    prismaMock.workout.findFirst.mockResolvedValue(null)
    workoutRepositoryMock.getById.mockResolvedValue(null)

    const handler = (await import('../../../../../server/api/workouts/[id].get')).default as any
    await expect(handler({})).rejects.toThrow('Workout not found')

    expect(prismaMock.workout.findFirst.mock.calls[0]![0].where.date).toEqual({
      gte: new Date('2026-06-15T04:00:00.000Z'),
      lte: new Date('2026-06-16T03:59:59.999Z')
    })
  })
})
