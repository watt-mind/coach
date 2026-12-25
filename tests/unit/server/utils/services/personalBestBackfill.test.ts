import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { backfillPersonalBestsForUser } from '../../../../../server/utils/services/personalBestBackfill'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn()
    },
    workout: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: {
    detectPBs: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findSeriesByWorkoutIds: vi.fn()
  }
}))

describe('backfillPersonalBestsForUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(pbDetectionService.detectPBs).mockResolvedValue([] as any)
  })

  it('skips work when the user is already backfilled', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      personalBestsBackfilledAt: new Date('2026-01-01T00:00:00Z')
    } as any)

    const result = await backfillPersonalBestsForUser('user-1')

    expect(result).toEqual({ skipped: true, workoutCount: 0 })
    expect(prisma.workout.findMany).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('detects PBs across historical workouts and marks the user backfilled', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      personalBestsBackfilledAt: null
    } as any)
    const workout = {
      id: 'workout-old',
      userId: 'user-1',
      type: 'Run',
      date: new Date('2023-04-15T00:00:00Z'),
      elevationGain: 90,
      averageHr: 168,
      averageCadence: 180,
      maxHr: 192,
      maxCadence: 194
    }
    vi.mocked(prisma.workout.findMany).mockResolvedValue([workout] as any)
    vi.mocked(workoutStreamRepository.findSeriesByWorkoutIds).mockResolvedValue(
      new Map([['workout-old', { time: [0, 1180], watts: null, distance: [0, 5000] } as any]])
    )

    const result = await backfillPersonalBestsForUser('user-1')

    expect(result).toEqual({ skipped: false, workoutCount: 1 })
    expect(workoutStreamRepository.findSeriesByWorkoutIds).toHaveBeenCalledWith(
      ['workout-old'],
      ['time', 'watts', 'distance']
    )
    expect(pbDetectionService.detectPBs).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workout-old' }),
      prisma
    )
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { personalBestsBackfilledAt: expect.any(Date) }
    })
  })

  it('marks users without workouts as done so backfill runs at most once', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      personalBestsBackfilledAt: null
    } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])

    const result = await backfillPersonalBestsForUser('user-1')

    expect(result).toEqual({ skipped: false, workoutCount: 0 })
    expect(workoutStreamRepository.findSeriesByWorkoutIds).not.toHaveBeenCalled()
    expect(pbDetectionService.detectPBs).not.toHaveBeenCalled()
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { personalBestsBackfilledAt: expect.any(Date) }
    })
  })
})
