import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import { requireAuth } from '../../../../../server/utils/auth-guard'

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

vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    report: {
      findMany: vi.fn(),
      findFirst: vi.fn()
    }
  }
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
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' } as any)
  })

  it('enqueues background PB backfill once per user instead of scanning streams synchronously', async () => {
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

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(dispatchTask).toHaveBeenCalledWith(
      'backfill-personal-bests',
      { userId: 'user-1' },
      {
        idempotencyKey: 'backfill-personal-bests:user-1',
        concurrencyKey: 'user-1',
        tags: ['user:user-1']
      }
    )
    expect(result.personalBests).toEqual(initialUser.personalBests)
  })

  it('does not enqueue backfill when personalBestsBackfilledAt is already set', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      personalBestsBackfilledAt: new Date('2026-03-01T00:00:00Z'),
      personalBests: []
    } as any)

    const handler = await getHandler()
    await handler({} as any)

    expect(dispatchTask).not.toHaveBeenCalled()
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
