import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { dispatchTask, getTaskRun } from '../../../../../server/utils/task-dispatcher'

import { requireAuth } from '../../../../../server/utils/auth-guard'

// No body measurements: the profile weight is the current one
vi.mock('../../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query || {})
vi.stubGlobal('getHeader', (event: any, name: string) => event.headers?.[name])
vi.stubGlobal('getCookie', (event: any, name: string) => event.cookies?.[name])
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn()
    },
    workout: {
      findFirst: vi.fn(),
      findMany: vi.fn()
    },
    personalBest: {
      findMany: vi.fn()
    },
    report: {
      findMany: vi.fn(),
      findFirst: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/task-dispatcher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/task-dispatcher')>()),
  dispatchTask: vi.fn(),
  getTaskRun: vi.fn()
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/scores/athlete-profile.get')
  return mod.default
}

describe('GET /api/scores/athlete-profile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1', email: 'athlete@example.com' } as any)
    vi.mocked(prisma.report.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.report.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' } as any)
    vi.mocked(getTaskRun).mockResolvedValue({ status: 'QUEUED' } as any)
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'user-1' } as any)
  })

  it('enqueues a per-user background backfill and returns stored personal bests immediately', async () => {
    const initialUser = {
      id: 'user-1',
      name: 'Tom',
      ftp: 280,
      weight: 70,
      maxHr: 190,
      nutritionTrackingEnabled: true,
      personalBestsBackfilledAt: null,
      currentFitnessScore: 90,
      recoveryCapacityScore: 88,
      nutritionComplianceScore: 80,
      trainingConsistencyScore: 92,
      profileLastUpdated: new Date('2026-03-19T12:00:00Z'),
      currentFitnessExplanation: null,
      recoveryCapacityExplanation: null,
      nutritionComplianceExplanation: null,
      trainingConsistencyExplanation: null,
      currentFitnessExplanationJson: null,
      recoveryCapacityExplanationJson: null,
      nutritionComplianceExplanationJson: null,
      trainingConsistencyExplanationJson: null,
      personalBests: [
        {
          id: 'pb-recent',
          type: 'RUN_5K',
          category: 'RUN',
          value: 1200,
          unit: 's',
          date: new Date('2025-08-01T00:00:00Z'),
          workoutId: 'workout-recent',
          metadata: null,
          workout: {
            averageHr: 165,
            averageCadence: 178
          }
        }
      ]
    }

    vi.mocked(prisma.user.findUnique).mockResolvedValue(initialUser as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ id: 'workout-old' } as any)

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(prisma.workout.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          isDuplicate: false
        }),
        select: { id: true }
      })
    )
    expect(prisma.workout.findMany).not.toHaveBeenCalled()
    expect(dispatchTask).toHaveBeenCalledWith(
      'rebuild-personal-bests',
      { userId: 'user-1', mode: 'backfill' },
      expect.objectContaining({
        concurrencyKey: 'user-1',
        tags: ['user:user-1'],
        idempotencyKey: 'pb-backfill:user-1'
      })
    )
    expect(result.personalBests).toEqual(initialUser.personalBests)
    expect(result.personalBestsPending).toBe(true)
  })

  it.each([
    ['FAILED', { personalBestsPending: false, personalBestsFailed: true, personalBests: [] }],
    [
      'COMPLETED',
      { personalBestsPending: false, personalBestsFailed: false, personalBests: [{ id: 'pb-1' }] }
    ]
  ])('does not wait for an earlier rebuild that is %s', async (status, expected) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      personalBestsBackfilledAt: null,
      personalBests: []
    } as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ id: 'workout-old' } as any)
    vi.mocked(getTaskRun).mockResolvedValue({ status } as any)
    vi.mocked(prisma.personalBest.findMany).mockResolvedValue([{ id: 'pb-1', type: 'X' }] as any)

    const handler = await getHandler()
    expect(await handler({} as any)).toMatchObject(expected)
  })

  it('reports a rebuild that could not be queued as failed, not as pending', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      personalBestsBackfilledAt: null,
      personalBests: []
    } as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ id: 'workout-old' } as any)
    vi.mocked(dispatchTask).mockRejectedValue(new Error('queue down'))
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {})

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(result).toMatchObject({ personalBestsPending: false, personalBestsFailed: true })
  })

  it('leaves the backfill open and does not enqueue a job for an account without workouts', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      personalBestsBackfilledAt: null,
      personalBests: []
    } as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(dispatchTask).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
    expect(result.personalBestsPending).toBe(false)
  })

  it('rechecks a running record after a legacy worker completed the last backfill', async () => {
    const handler = await getHandler()
    const stamp = new Date('2026-12-26T14:00Z')
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ id: 'run' } as any)
    for (const [marker, expected] of [
      [null, true],
      [new Date(stamp.getTime() - 1), true],
      [stamp, false]
    ] as const) {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        personalBestsBackfilledAt: stamp,
        runningRecordsV1At: marker,
        personalBests: [{ type: 'RUN_1K', category: 'RUN', value: 300 }]
      } as any)
      expect((await handler({} as any)).personalBestsPending).toBe(expected)
    }
  })
  it('shows an older running record under a cycling type as a running record', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      personalBestsBackfilledAt: new Date(),
      personalBests: [{ type: 'POWER_20M', category: 'RUN', value: 400 }]
    } as any)

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(result.personalBests).toEqual([{ type: 'RUN_POWER_20M', category: 'RUN', value: 400 }])
  })

  it.each([
    ['FAILED', true],
    ['COMPLETED', false]
  ])('after a %s latest profile run reports lastUpdateFailed %s', async (status, failed) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      personalBestsBackfilledAt: new Date(),
      personalBests: []
    } as any)
    vi.mocked(prisma.report.findFirst).mockResolvedValue({ status } as any)

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(result.scores.lastUpdateFailed).toBe(failed)
  })
})
