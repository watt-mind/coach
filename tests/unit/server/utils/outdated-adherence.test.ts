import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'
import { editWorkout } from '../../../../server/utils/services/workoutEditService'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      updateManyAndReturn: vi.fn()
    },
    planAdherence: { deleteMany: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../server/utils/workout-insight-email', () => ({
  queueWorkoutInsightEmail: vi.fn()
}))
vi.mock('../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn(),
  recalculateStressAfterMove: vi.fn()
}))
vi.mock('../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn().mockResolvedValue(false)
}))

const stored: any = {
  id: 'w1',
  userId: 'u1',
  source: 'garmin',
  type: 'Ride',
  title: 'Ride',
  date: new Date('2026-07-01T08:00:00Z'),
  durationSec: 3600,
  distanceMeters: 30000,
  averageWatts: 200,
  normalizedPower: 210,
  trainingLoad: 60,
  tss: 60,
  plannedWorkoutId: 'p1',
  manuallyEditedFields: [],
  isDuplicate: false
}
const discarded = () => vi.mocked(prisma.planAdherence.deleteMany).mock.calls

describe('the comparison with the plan', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(stored)
    vi.mocked(prisma.workout.updateManyAndReturn).mockResolvedValue([])
    vi.mocked(prisma.workout.update).mockImplementation((async ({ data }: any) => ({
      ...stored,
      ...data
    })) as any)
    vi.mocked(prisma.workout.upsert).mockImplementation((async ({ update }: any) => ({
      ...stored,
      ...update
    })) as any)
  })

  it.each([
    ['duration', { durationSec: 1800 }],
    ['distance', { distanceMeters: null }],
    ['load', { trainingLoad: 30 }],
    ['sport', { type: 'VirtualRide' }]
  ])('goes when the athlete corrects the %s', async (_name, edit) => {
    await editWorkout('u1', stored, edit)
    expect(discarded()).toEqual([[{ where: { workoutId: 'w1' } }]])
  })

  it.each([
    ['title', { title: 'Easy ride' }],
    ['calories', { calories: 700 }],
    ['duration to the same value', { durationSec: 3600 }]
  ])('stays when the athlete edits the %s', async (_name, edit) => {
    await editWorkout('u1', stored, edit)
    expect(discarded()).toEqual([])
  })

  const sync = (update: any) =>
    workoutRepository.upsert('u1', 'garmin', 'ext', {} as any, update as any)

  it.each([{ durationSec: 1800 }, { distanceMeters: 15000 }, { averageWatts: 250 }])(
    'goes when the provider sends %o',
    async (update) => {
      await sync(update)
      expect(discarded()).toHaveLength(1)
    }
  )

  it('stays when a sync only rounds differently or has no power', async () => {
    await sync({ durationSec: 3601, averageWatts: null, normalizedPower: 208 })
    expect(discarded()).toEqual([])
  })

  it('stays when the athlete corrected the value that the provider sends', async () => {
    const corrected = { ...stored, manuallyEditedFields: ['durationSec'] }
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(corrected)
    await sync({ durationSec: 1800 })
    expect(discarded()).toEqual([])
  })
})
