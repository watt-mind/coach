import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { recalculateStressAfterDate } from '../../../../../server/utils/calculate-workout-stress'
import { isDerivedTSS, recalculateDerivedTSS } from '../../../../../server/utils/normalize-tss'
import {
  publishLinkEvents,
  unlinkMovedWorkout
} from '../../../../../server/utils/planned-workout-linking'
import { isNutritionTrackingEnabled } from '../../../../../server/utils/nutrition/feature'
import patchHandler from '../../../../../server/api/workouts/[id].patch'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ timezone: 'America/New_York' })) },
    workout: { findUnique: vi.fn(async () => null) }
  }
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn(async () => ({ tss: 62 })),
  isDerivedTSS: vi.fn(async () => false),
  recalculateDerivedTSS: vi.fn(async () => ({ tss: 72 }))
}))
vi.mock('../../../../../server/utils/planned-workout-linking', () => ({
  publishLinkEvents: vi.fn(async () => {}),
  unlinkMovedWorkout: vi.fn(async () => 'p')
}))
vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { updateForEdit: vi.fn() }
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn()
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { refreshFuelingPlanForWorkout: vi.fn() }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn() }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getById: vi.fn(), update: vi.fn(), markAnalysisOutdated: vi.fn() }
}))

const date = new Date('2026-03-10T08:00:00.000Z')
const workout = { id: 'w', date, tss: 50, calories: 600, durationSec: 3600 }
/** Saves like the repository: a failure in the transaction leaves nothing saved. */
const saveIn = (row: any, tx: any) =>
  vi.mocked(workoutRepository.update).mockImplementation((async (
    _id: string,
    data: object,
    _condition: unknown,
    afterUpdate: any
  ) => {
    const saved = { ...row, ...data }
    await afterUpdate?.(saved, tx)
    return saved
  }) as any)
const patch = (body: any) => (patchHandler as any)({ context: { params: { id: 'w' } }, body })

it.each(['2026-02-29T10:00:00Z', '2026-02-29T10:00:00', '2026-02-29'])(
  'refuses %s, which is no day',
  async (value) => {
    await expect(patch({ date: value })).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepository.update).not.toHaveBeenCalled()
  }
)

describe('fueling after a workout edit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)
    vi.mocked(workoutRepository.getById).mockResolvedValue({ ...workout } as any)
    vi.mocked(workoutRepository.update).mockImplementation(
      async (_id, data) => ({ ...workout, ...data }) as any
    )
  })

  it.each([{ calories: 1200 }, { calories: 0 }, { durationSec: 5400 }])(
    'recalculates the day once for %o',
    async (body) => {
      await patch(body)

      expect(metabolicService.refreshFuelingPlanForWorkout).toHaveBeenCalledExactlyOnceWith(
        'user-1',
        date
      )
    }
  )

  it('leaves the plan alone for unchanged values and descriptive edits', async () => {
    await patch({ title: 'Renamed', calories: 600, durationSec: 3600 })

    expect(metabolicService.refreshFuelingPlanForWorkout).not.toHaveBeenCalled()
  })

  it('does not recalculate when nutrition tracking is off', async () => {
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)

    await patch({ calories: 1200 })

    expect(metabolicService.refreshFuelingPlanForWorkout).not.toHaveBeenCalled()
  })
})

describe('remembering what the athlete corrected', () => {
  const stored = { ...workout, title: 'Ride', trainingLoad: null, description: null }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workoutRepository.getById).mockResolvedValue(stored as any)
    vi.mocked(workoutRepository.update).mockImplementation(
      async (_id, data) => ({ ...stored, ...data }) as any
    )
  })

  const saved = () => vi.mocked(workoutRepository.update).mock.calls[0]![1] as any

  it('names only the changed values of a form that sends everything back', async () => {
    await patch({
      title: 'Morning ride',
      description: '',
      durationSec: 3600,
      date: '2026-03-10T08:00:00.000Z',
      tss: 50,
      trainingLoad: 50
    })

    expect(saved().manuallyEditedFields).toEqual(['title'])
  })

  it('refuses to move a completed workout to a future day', async () => {
    const tomorrow = new Date(Date.now() + 36 * 3_600_000).toISOString()
    await expect(patch({ date: tomorrow })).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepository.update).not.toHaveBeenCalled()
  })

  it('still moves the time of a workout that is dated ahead already', async () => {
    const ahead = { ...stored, date: new Date('2099-03-10T12:00:00.000Z') }
    vi.mocked(workoutRepository.getById).mockResolvedValue(ahead as any)
    await patch({ date: '2099-03-10T13:00:00.000Z' })
    expect(saved().date).toEqual(new Date('2099-03-10T13:00:00.000Z'))
  })

  it('checks the plan of a moved recording', async () => {
    const linked = { ...stored, plannedWorkoutId: 'p' }
    const tx = {}
    saveIn(linked, tx)
    vi.mocked(workoutRepository.getById).mockResolvedValue(linked as any)
    await patch({ title: 'Renamed', date: date.toISOString() })
    expect(unlinkMovedWorkout).not.toHaveBeenCalled()
    const result = await patch({ date: '2026-03-15T08:00:00.000Z' })
    expect(unlinkMovedWorkout).toHaveBeenCalledWith(tx, 'user-1', 'w', date, 'America/New_York')
    expect(result.workout.plannedWorkoutId).toBeNull()
    expect(publishLinkEvents).toHaveBeenCalledExactlyOnceWith('user-1', 'w', 'p')
  })

  it('does not save a new date when the plan cannot be released with it', async () => {
    const linked = { ...stored, plannedWorkoutId: 'p' }
    saveIn(linked, {})
    vi.mocked(workoutRepository.getById).mockResolvedValue(linked as any)
    vi.mocked(unlinkMovedWorkout).mockRejectedValueOnce(new Error('deadlock'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    await expect(patch({ date: '2026-03-15T08:00:00.000Z' })).rejects.toMatchObject({
      statusCode: 500
    })
  })

  it('discards the comparison with the plan in the transaction that saves the edit', async () => {
    const deleteMany = vi.fn()
    saveIn(stored, { planAdherence: { deleteMany } })
    await patch({ distanceMeters: 10_000 })
    expect(deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { workoutId: 'w' } })
  })

  it('adds custom metrics and tags to those that another editor saved meanwhile', async () => {
    const read = { ...stored, customMetrics: { sauna: 1 }, tags: [] }
    const row = { ...read, customMetrics: { stomachFeel: 5, sauna: 1 }, tags: ['local:hot'] }
    const update = vi.fn(async ({ data }: any) => ({ ...row, ...data }))
    saveIn(row, { workout: { update } })
    vi.mocked(workoutRepository.getById).mockResolvedValue(read as any)

    const { workout: result } = await patch({ customMetrics: { sauna: 2 }, addTags: ['windy'] })

    expect(result.customMetrics).toEqual({ stomachFeel: 5, sauna: 2 })
    expect(result.tags).toEqual(['local:hot', 'windy'])
    expect(update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'w' },
      data: { customMetrics: result.customMetrics, tags: result.tags }
    })
  })

  it.each([
    [{ distanceMeters: 4000 }, 4000 / 1500],
    [{ durationSec: 2000 }, 2.5],
    [{ distanceMeters: null }, null],
    [{ title: 'Renamed' }, undefined]
  ])('keeps the average speed in step with %o', async (body, speed) => {
    const run = { ...stored, distanceMeters: 5000, durationSec: 1500, averageSpeed: 3.333 }
    vi.mocked(workoutRepository.getById).mockResolvedValue(run as any)
    await patch(body)
    expect(saved().averageSpeed).toBe(speed)
  })

  it('refuses a new negative value but not one that an old import left', async () => {
    const odd = { ...stored, calories: -5, distanceMeters: -20 }
    vi.mocked(workoutRepository.getById).mockResolvedValue(odd as any)

    await expect(patch({ calories: -6 })).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepository.update).not.toHaveBeenCalled()

    await patch({ title: 'Renamed', calories: -5, distanceMeters: -20 })
    expect(saved().title).toBe('Renamed')
  })

  it.each([
    ['2026-01-02T00:15:00', '2026-01-02T05:15:00.000Z'],
    ['2026-01-02', '2026-01-02T17:00:00.000Z'],
    ['2026-01-02T00:15:00+01:00', '2026-01-01T23:15:00.000Z']
  ])('reads the date %s on the clock of the athlete', async (entered, expected) => {
    await patch({ date: entered }).catch(() => {})
    expect(saved().date.toISOString()).toBe(expected)
  })

  it('records an explicit zero over a provider placeholder', async () => {
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      ...stored,
      source: 'garmin',
      tss: 0,
      trainingLoad: null,
      hrLoad: 48,
      manuallyEditedFields: []
    } as any)
    await patch({ tss: 0, trainingLoad: 0 })
    expect(saved()).toMatchObject({
      tss: 0,
      trainingLoad: 0,
      manuallyEditedFields: ['tss', 'trainingLoad']
    })
  })

  it('protects both load fields after a corrected load', async () => {
    await patch({ tss: 80, trainingLoad: 80 })

    expect(saved().manuallyEditedFields).toEqual(['tss', 'trainingLoad'])
  })

  it.each([{ trainingLoad: 45 }, { tss: 45, trainingLoad: 45 }])(
    'takes %o over a stored TSS of 0 as a correction',
    async (body) => {
      const zero = { ...stored, tss: 0, trainingLoad: 45 }
      vi.mocked(workoutRepository.getById).mockResolvedValue(zero as any)

      await patch(body)

      expect(saved()).toMatchObject({ tss: 45, manuallyEditedFields: ['tss', 'trainingLoad'] })
    }
  )

  it.each([42, 0])('takes a training load of %s that comes alone as the TSS', async (load) => {
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      ...stored,
      tss: 60,
      trainingLoad: 60
    } as any)

    await patch({ trainingLoad: load })

    expect(saved()).toEqual({
      tss: load,
      trainingLoad: load,
      manuallyEditedFields: ['tss', 'trainingLoad']
    })
  })

  it('takes a training load of 0 beside an emptied TSS as the load', async () => {
    const row = { ...stored, source: 'intervals', tss: 80, trainingLoad: 80 }
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      ...row,
      rawJson: { icu_training_load: 80 }
    } as any)

    await patch({ tss: null, trainingLoad: 0 })

    expect(saved()).toEqual({
      tss: 0,
      trainingLoad: 0,
      manuallyEditedFields: ['tss', 'trainingLoad']
    })
  })

  it.each([
    ['strava', null],
    ['intervals', 70]
  ])('gives a cleared load back to %s', async (source, trainingLoad) => {
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      ...stored,
      source,
      rawJson: { icu_training_load: 70 },
      trainingLoad: 50,
      manuallyEditedFields: ['title', 'tss', 'trainingLoad']
    } as any)

    const result = await patch({ tss: null, trainingLoad: null })

    expect(saved()).toEqual({ tss: null, trainingLoad, manuallyEditedFields: ['title'] })
    expect(result.workout.tss).toBe(62)
  })
})

describe('analysis after a workout edit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    vi.mocked(workoutRepository.getById).mockResolvedValue({ ...workout } as any)
    vi.mocked(workoutRepository.update).mockImplementation(
      async (_id, data) => ({ ...workout, ...data }) as any
    )
    vi.mocked(workoutRepository.markAnalysisOutdated).mockResolvedValue(true)
  })

  it.each([{ durationSec: 2700 }, { type: 'Run' }, { tss: 0 }, { distanceMeters: 1000 }])(
    'marks it outdated after %o',
    async (body) => {
      const result = await patch(body)

      expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledWith('w')
      expect(result.workout.aiAnalysisStatus).toBe('OUTDATED')
    }
  )

  it('keeps it after a rename', async () => {
    await patch({ title: 'Morning ride', description: 'Windy', calories: 600, tss: 50 })

    expect(workoutRepository.markAnalysisOutdated).not.toHaveBeenCalled()
  })
})

describe('a load of our own after an edit (CW-1392)', () => {
  const strength = { ...workout, source: 'garmin', type: 'WeightTraining', tss: 36, ftp: 200 }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    vi.mocked(isDerivedTSS).mockResolvedValue(true)
    vi.mocked(workoutRepository.getById).mockResolvedValue({ ...strength } as any)
    vi.mocked(workoutRepository.update).mockImplementation(
      async (_id, data) => ({ ...strength, ...data }) as any
    )
  })

  it('follows a corrected duration, and fitness from that day on', async () => {
    const result = await patch({ durationSec: 7200 })

    expect(recalculateDerivedTSS).toHaveBeenCalledExactlyOnceWith('w', 'user-1')
    expect(result.workout.tss).toBe(72)
    expect(recalculateStressAfterDate).toHaveBeenCalledExactlyOnceWith('user-1', date)
    expect(vi.mocked(workoutRepository.update).mock.calls[0]![1]).not.toHaveProperty('ftp')
  })

  it('uses the new profile when an old outdoor ride is corrected to an indoor ride', async () => {
    const ride = { ...strength, type: 'Ride', intensity: 0.6 }
    vi.mocked(workoutRepository.getById).mockResolvedValue(ride as any)
    vi.mocked(workoutRepository.update).mockImplementation(
      async (_id, data) => ({ ...ride, ...data }) as any
    )
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([
      { id: 'outdoor', types: ['Ride'], ftp: 200 },
      { id: 'indoor', types: ['VirtualRide'], ftp: 240 }
    ])

    await patch({ type: 'VirtualRide' })
    expect(vi.mocked(workoutRepository.update).mock.calls[0]![1]).toMatchObject({
      type: 'VirtualRide',
      ftp: null,
      intensity: null
    })
    expect(recalculateDerivedTSS).toHaveBeenCalledExactlyOnceWith('w', 'user-1')

    await patch({ type: 'GravelRide' })
    expect(vi.mocked(workoutRepository.update).mock.calls[1]![1]).not.toHaveProperty('ftp')
  })

  it('follows a corrected sport, without the FTP of the old one', async () => {
    await patch({ type: 'Run' })

    expect(vi.mocked(workoutRepository.update).mock.calls[0]![1]).toMatchObject({ ftp: null })
    expect(recalculateDerivedTSS).toHaveBeenCalledOnce()

    // Also when the load is not ours, but not an FTP that the provider sent
    vi.mocked(isDerivedTSS).mockResolvedValue(false)
    await patch({ type: 'Run' })
    expect(vi.mocked(workoutRepository.update).mock.calls[1]![1]).toMatchObject({ ftp: null })
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      ...strength,
      rawJson: { icu_ftp: 200 }
    } as any)
    await patch({ type: 'Run' })
    expect(vi.mocked(workoutRepository.update).mock.calls[2]![1]).not.toHaveProperty('ftp')
  })

  it.each([
    [{ title: 'Gym' }, true],
    [{ durationSec: 7200, tss: 50 }, true],
    [{ durationSec: 7200 }, false]
  ])('stays after %o when derived is %s', async (body, isDerived) => {
    vi.mocked(isDerivedTSS).mockResolvedValue(isDerived)
    await patch(body)
    expect(recalculateDerivedTSS).not.toHaveBeenCalled()
  })
})

describe('an edit beside another one', () => {
  it('is refused when both together are impossible', async () => {
    vi.clearAllMocks()
    const run = { ...workout, type: 'Run', distanceMeters: 10_000, manuallyEditedFields: [] }
    vi.mocked(workoutRepository.getById).mockResolvedValue(run as any)
    vi.mocked(workoutRepository.update).mockRejectedValueOnce({ code: 'P2025' })
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({ ...run, durationSec: 1200 } as any)

    await expect(patch({ distanceMeters: 30_000 })).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepository.update).toHaveBeenCalledOnce()
    expect(vi.mocked(workoutRepository.update).mock.calls[0]![2]).toMatchObject({
      durationSec: 3600,
      distanceMeters: 10_000
    })
  })
})

describe('impossible values in a workout edit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    vi.mocked(workoutRepository.update).mockResolvedValue({ ...workout } as any)
  })

  it.each([
    { durationSec: 0 },
    { durationSec: -60 },
    { durationSec: 8 * 86400 },
    { distanceMeters: -4000 },
    { distanceMeters: 4_000_000 },
    { calories: -1 },
    { elevationGain: -5 }
  ])('refuses %o', async (body) => {
    vi.mocked(workoutRepository.getById).mockResolvedValue({ ...workout } as any)

    await expect(patch(body)).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepository.update).not.toHaveBeenCalled()
  })

  it('does not let an old one block other changes', async () => {
    vi.mocked(workoutRepository.getById).mockResolvedValue({ ...workout, durationSec: 0 } as any)

    await patch({ title: 'Renamed', durationSec: 0 })

    expect(workoutRepository.update).toHaveBeenCalled()
  })
})
