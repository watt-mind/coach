import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'
import { pbDetectionService } from '../../../../server/utils/services/pbDetectionService'
import { USER_LOCK_TRANSACTION } from '../../../../server/utils/user-lock'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'
import { editWorkout } from '../../../../server/utils/services/workoutEditService'
import { isAnalyzedDifferently } from '../../../../server/utils/outdated-adherence'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
    workout: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      updateManyAndReturn: vi.fn()
    },
    $queryRaw: vi.fn(async () => []),
    planAdherence: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (run: any) =>
      run((await import('../../../../server/utils/db')).prisma)
    )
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

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({}))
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

  it('moves the records of a workout moved to another date', async () => {
    const date = new Date('2026-06-20T08:00:00Z')
    const rebuild = { types: ['POWER_5S'], detectWorkoutId: 'w1' }
    const update = vi
      .spyOn(pbDetectionService, 'updateForEdit')
      .mockImplementation(async (_before, updated) => {
        expect(updated.date).toEqual(date)
        return rebuild
      })

    await editWorkout('u1', stored, { date })

    expect(update).toHaveBeenCalledWith(stored, expect.objectContaining({ id: 'w1' }), prisma)
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'rebuild-personal-bests',
      { userId: 'u1', mode: 'rebuild', ...rebuild },
      expect.objectContaining({ concurrencyKey: 'u1' })
    )
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.anything(), USER_LOCK_TRANSACTION)
    update.mockRestore()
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

  it.each([{ tss: 95 }, { tss: null, trainingLoad: 95 }])(
    'goes when the provider corrects the load: %o',
    async (update) => {
      await sync(update)
      expect(discarded()).toHaveLength(1)
    }
  )

  it.each([
    // The load is worked out again after the import
    { tss: null, trainingLoad: null, trimp: 40 },
    { tss: null, trainingLoad: 60 },
    { tss: 60.9 }
  ])('stays when a repeated sync sends %o', async (update) => {
    await sync(update)
    expect(discarded()).toEqual([])
  })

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

describe('the analysis after an import', () => {
  const analyzed = { ...stored, averageHr: 150, plannedWorkoutId: null }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(analyzed)
    vi.mocked(prisma.workout.updateManyAndReturn).mockResolvedValue([{ userId: 'u1' }] as any)
    vi.mocked(prisma.workout.upsert).mockImplementation((async ({ update }: any) => ({
      ...analyzed,
      ...update
    })) as any)
  })
  const sync = (update: any) =>
    workoutRepository.upsert('u1', 'intervals', 'ext', {} as any, update as any)

  it.each([
    { distanceMeters: 60000 },
    { durationSec: 1800 },
    { averageWatts: 250 },
    { averageHr: 130 },
    { tss: 95 },
    { type: 'Run' }
  ])('is outdated when the provider sends %o', async (update) => {
    await sync(update)
    // A run that is still working keeps its status, or the next sync would start another one
    expect(prisma.workout.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: { id: 'w1', aiAnalysisStatus: { in: ['COMPLETED'] } },
        data: expect.objectContaining({ aiAnalysisStatus: 'OUTDATED', overallScore: null })
      })
    )
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each([
    { title: 'Renamed', description: 'Windy' },
    { durationSec: 3601, distanceMeters: 30012.4, averageHr: 151 },
    { averageWatts: null, normalizedPower: null, averageHr: null },
    { tss: null, trainingLoad: 60 }
  ])('stays when the provider sends %o', async (update) => {
    await sync(update)
    expect(prisma.workout.updateManyAndReturn).not.toHaveBeenCalled()
  })

  it('is marked before the import commits, as a repeated one sees no change', async () => {
    let isMarkedInside = false
    vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: any) => {
      const result = await run(prisma)
      isMarkedInside = vi.mocked(prisma.workout.updateManyAndReturn).mock.calls.length === 1
      return result
    }) as any)
    await sync({ distanceMeters: 60000 })
    expect(isMarkedInside).toBe(true)
    expect(prisma.workout.updateManyAndReturn).toHaveBeenCalledOnce()
  })

  it('stays when the athlete corrected the value that the provider sends', async () => {
    const corrected = { ...analyzed, manuallyEditedFields: ['distanceMeters'] }
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(corrected)
    await sync({ distanceMeters: 60000 })
    expect(prisma.workout.updateManyAndReturn).not.toHaveBeenCalled()
  })
})

describe('the session RPE load', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(stored)
    vi.mocked(prisma.workout.updateManyAndReturn).mockResolvedValue([])
    vi.mocked(prisma.workout.update).mockImplementation((async ({ data }: any) => ({
      ...stored,
      ...data
    })) as any)
  })

  const written = () => vi.mocked(prisma.workout.update).mock.calls[0]![0].data as any

  it.each([
    [
      'the duration',
      { durationSec: 3600 },
      {},
      { rpe: 6, sessionRpe: 270, durationSec: 2700 },
      360
    ],
    ['the effort', {}, { rpe: 8 }, { rpe: 6, sessionRpe: 360, durationSec: 3600 }, 480]
  ])('follows an edit of %s', async (_name, edit, extra, values, expected) => {
    await editWorkout('u1', { ...stored, ...values }, edit, extra)
    expect(written().sessionRpe).toBe(expected)
  })

  it.each([
    ['neither value changed', { durationSec: 3600, title: 'Easy' }, { rpe: 6 }],
    ['there is no effort to derive it from', { durationSec: 1800 }, { rpe: null }]
  ])('keeps the provider value when %s', async (_name, edit, values) => {
    await editWorkout('u1', { ...stored, sessionRpe: 300, ...values }, edit)
    expect(written()).not.toHaveProperty('sessionRpe')
  })

  it('goes with a cleared effort', async () => {
    const workout = { ...stored, sessionRpe: 360, rpe: 6 }
    await editWorkout('u1', workout, {}, { rpe: null, sessionRpe: null })
    expect(written()).toMatchObject({ rpe: null, sessionRpe: null })
  })

  it('keeps the provider value when the same effort is sent again', async () => {
    const workout = { ...stored, sessionRpe: 300, rpe: 6 }
    await editWorkout('u1', workout, {}, { rpe: 6, feel: 4 })
    expect(written()).not.toHaveProperty('sessionRpe')
  })
})

it.each([
  ['a first rating', { rpe: null, feel: null, sessionRpe: null }, false],
  ['another rating', { rpe: 4, feel: 3, sessionRpe: 240 }, true]
])('an import with %s outdates the analysis: %s', (_name, before, isOutdated) => {
  const after = { rpe: 8, feel: 2, sessionRpe: 480 }
  expect(isAnalyzedDifferently({ ...stored, ...before }, { ...stored, ...after })).toBe(isOutdated)
})
