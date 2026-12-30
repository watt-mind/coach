import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../server/utils/canonical-planned-workout-write'
import { restartStructureGeneration } from '../../../../server/utils/planned-workout-structure-trigger'
import { prisma } from '../../../../server/utils/db'
import { publishActivityEvent } from '../../../../server/utils/activity-realtime'
import { syncPlannedWorkoutToIntervals } from '../../../../server/utils/intervals-sync'
import {
  createPlannedWorkoutForUser,
  deletePlannedWorkoutForUser,
  takeOverPlannedWorkout,
  updatePlannedWorkoutForUser
} from '../../../../server/utils/planned-workout-service'
import { plannedWorkoutRepository } from '../../../../server/utils/repositories/plannedWorkoutRepository'
import { isNutritionTrackingEnabled } from '../../../../server/utils/nutrition/feature'
import { metabolicService } from '../../../../server/utils/services/metabolicService'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    workoutTemplate: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn() },
    plannedWorkout: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(async () => 0),
      update: vi.fn()
    },
    event: { findUnique: vi.fn(), count: vi.fn(async () => 0) },
    syncQueue: { updateMany: vi.fn(), create: vi.fn() },
    workoutStructureGenerationRun: { updateMany: vi.fn(), findFirst: vi.fn() },
    llmUsage: { findFirst: vi.fn() },
    $transaction: vi.fn()
  }
}))

vi.mock('../../../../server/utils/intervals', () => ({
  deleteIntervalsPlannedWorkout: vi.fn(),
  normalizeIntervalsSportType: vi.fn((value: string) => value),
  isIntervalsEventId: vi.fn((value: unknown) => /^\d+$/.test(String(value))),
  cleanIntervalsDescription: vi.fn((value: string) => value)
}))

vi.mock('../../../../server/utils/intervals-sync', () => ({
  intervalsPublishTarget: (_id: string, externalId: string) => ({ externalId }),
  queueSyncOperation: vi.fn(),
  removeReplacedPlannedWorkoutsFromIntervals: vi.fn(),
  syncPlannedWorkoutToIntervals: vi.fn()
}))

vi.mock('../../../../server/utils/planned-workout-structure-trigger', async (importActual) => ({
  ...(await importActual<object>()),
  restartStructureGeneration: vi.fn()
}))

vi.mock('../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

vi.mock('../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    create: vi.fn(),
    getById: vi.fn(),
    update: vi.fn(),
    delete: vi.fn()
  }
}))

vi.mock('../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn(),
    // One day after the other, so that the tests see each of them
    calculateFuelingPlansForRange: vi.fn(async () => {
      throw new Error('not together')
    })
  }
}))

// Every day has a stored row
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn(async (_userId: string, range: { startDate: Date; endDate: Date }) => {
      const rows = []
      for (let at = +range.startDate; at <= +range.endDate; at += 86_400_000) {
        rows.push({ date: new Date(at) })
      }
      return rows
    })
  }
}))

vi.mock('../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))

vi.mock('../../../../server/utils/workout-converter', () => ({
  WorkoutConverter: {
    toIntervalsICU: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

describe('deletePlannedWorkoutForUser (CW-1222)', () => {
  it.each([
    ['done', { synced: true }, undefined],
    ['queued', { synced: false, error: 'Intervals API error: 503' }, 'pending']
  ])('reports a removal from Intervals.icu that is %s', async (_case, sync, syncStatus) => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'int-1' } as any)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'w1',
      externalId: '123'
    } as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValueOnce({ success: true, ...sync })

    const result = await deletePlannedWorkoutForUser('user-1', 'w1')

    expect(syncPlannedWorkoutToIntervals).toHaveBeenCalledWith(
      'DELETE',
      { id: 'w1', externalId: '123' },
      'user-1'
    )
    expect(plannedWorkoutRepository.delete).toHaveBeenCalledWith('w1', 'user-1')
    expect(result.syncStatus).toBe(syncStatus)
  })

  const target = (externalId: string | null, createdByCoachWatts = false) => [
    { externalId, createdByCoachWatts }
  ]
  it.each([
    ['generated and published', { managedBy: 'COACH_WATTS', externalId: '1' }, '1'],
    [
      'taken over after its publication',
      { externalId: '1', publishTargets: target('1', true) },
      '1'
    ],
    ['known only by its target', { externalId: 'ai-1', publishTargets: target('2', true) }, '2'],
    [
      'imported and edited before the origin was recorded',
      { externalId: '1', publishTargets: target('1') },
      undefined
    ],
    [
      'generated and recreated, with an older target',
      { managedBy: 'COACH_WATTS', externalId: '3', publishTargets: target('1') },
      '3'
    ],
    [
      'generated and recreated, with the new event only on its target',
      { managedBy: 'COACH_WATTS', externalId: '1', publishTargets: target('3', true) },
      '3'
    ],
    ['imported', { externalId: '1' }, undefined],
    [
      'imported, with a failed update',
      { externalId: '1', publishTargets: target(null) },
      undefined
    ],
    ['local', { managedBy: 'COACH_WATTS', externalId: 'ai-1' }, undefined]
  ])('with sync off, handles a workout that is %s', async (_case, fields, removed) => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({
      settings: { importPlannedWorkouts: false }
    } as any)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'w1',
      managedBy: 'USER',
      publishTargets: [],
      ...fields
    } as any)
    vi.mocked(syncPlannedWorkoutToIntervals)
      .mockReset()
      .mockResolvedValue({ success: true, synced: true })

    await deletePlannedWorkoutForUser('user-1', 'w1')

    expect(
      vi.mocked(syncPlannedWorkoutToIntervals).mock.calls.map(([, payload]) => payload.externalId)
    ).toEqual(removed ? [removed] : [])
  })

  it.each([
    ['of a workout stays away', 0, true, 'does not bring it back'],
    ['of a race comes back with it', 1, false, 'brings it back']
  ])('an imported event %s', async (_case, races, isHidden, message) => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    vi.mocked(prisma.event.count).mockResolvedValueOnce(races)
    vi.mocked(prisma.syncQueue.create).mockReset()
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'w1',
      managedBy: 'USER',
      externalId: '3',
      publishTargets: []
    } as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockReset()

    const result = await deletePlannedWorkoutForUser('user-1', 'w1', { publishedOnly: true })

    expect(result.message).toContain(message)
    expect(syncPlannedWorkoutToIntervals).not.toHaveBeenCalled()
    expect(vi.mocked(prisma.syncQueue.create).mock.calls.map(([{ data }]) => data)).toEqual(
      isHidden ? [expect.objectContaining({ operation: 'HIDE', payload: { externalId: '3' } })] : []
    )
  })

  it('with sync on, still removes an imported workout that was edited', async () => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'w1',
      managedBy: 'USER',
      externalId: '3',
      publishTargets: target('1')
    } as any)
    vi.mocked(syncPlannedWorkoutToIntervals)
      .mockReset()
      .mockResolvedValue({ success: true, synced: true })

    await deletePlannedWorkoutForUser('user-1', 'w1')

    expect(vi.mocked(syncPlannedWorkoutToIntervals).mock.lastCall![1].externalId).toBe('3')
  })
})

describe('events that Coach Watts published (CW-1206)', () => {
  it.each([
    [
      'is published',
      { success: true, synced: true, result: { id: 55 } },
      { syncStatus: 'SYNCED', externalId: '55', rawJson: { id: 55 } }
    ],
    [
      'waits in the queue',
      { success: true, synced: false, error: 'Intervals API error: 503' },
      { syncStatus: 'PENDING', syncError: 'Intervals API error: 503' }
    ]
  ])('publishes a created workout after saving it, which %s', async (_case, sync, saved) => {
    const steps = [{ type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } }]
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    vi.mocked(plannedWorkoutRepository.create).mockResolvedValueOnce({ id: 'new' } as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValueOnce(sync)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValueOnce({ id: 'new' } as any)
    await createPlannedWorkoutForUser('user-1', {
      date: '2026-07-19',
      title: 'Ride',
      structuredWorkout: { steps }
    })

    expect(vi.mocked(plannedWorkoutRepository.create).mock.lastCall![0].syncStatus).toBe('PENDING')
    // The saved workout has an id, so a failed publication can be queued.
    expect(syncPlannedWorkoutToIntervals).toHaveBeenLastCalledWith(
      'CREATE',
      expect.objectContaining({ id: 'new' }),
      'user-1'
    )
    expect(plannedWorkoutRepository.update).toHaveBeenLastCalledWith(
      'new',
      'user-1',
      expect.objectContaining(saved)
    )
  })

  it('records the event of a generated workout when the athlete takes it over', async () => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({
      settings: { importPlannedWorkouts: false }
    } as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValue({ date: new Date() } as any)
    const edit = async (managedBy: string, fields: object = {}) => {
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
        id: 'w1',
        externalId: '55',
        managedBy,
        ...fields
      } as any)
      await updatePlannedWorkoutForUser('user-1', 'w1', { title: 'New' })
      return vi.mocked(plannedWorkoutRepository.update).mock.lastCall![2]
    }

    expect(await edit('COACH_WATTS')).toMatchObject({ publishTargets: { externalId: '55' } })
    expect(await edit('USER')).not.toHaveProperty('publishTargets')
    // A publish can record the event only on its target.
    const onTarget = { externalId: 'ai-1', publishTargets: [{ externalId: '56' }] }
    expect(await edit('COACH_WATTS', onTarget)).toMatchObject({
      publishTargets: { externalId: '56' }
    })
  })
})

describe('normalizePlannedWorkoutDate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('preserves the literal calendar day from ISO timestamps with offsets', async () => {
    const { normalizePlannedWorkoutDate } =
      await import('../../../../server/utils/planned-workout-service')

    expect(normalizePlannedWorkoutDate('2026-07-16T00:00:00+02:00').toISOString()).toBe(
      '2026-07-16T00:00:00.000Z'
    )
  })

  it('keeps plain date strings at UTC midnight', async () => {
    const { normalizePlannedWorkoutDate } =
      await import('../../../../server/utils/planned-workout-service')

    expect(normalizePlannedWorkoutDate('2026-07-19').toISOString()).toBe('2026-07-19T00:00:00.000Z')
  })

  it.each(['2027-02-29', '2027-02-29T00:00:00.000Z', '2027-13-01'])(
    'refuses %s, which is no day',
    async (value) => {
      const { normalizePlannedWorkoutDate } =
        await import('../../../../server/utils/planned-workout-service')

      expect(() => normalizePlannedWorkoutDate(value)).toThrow(
        expect.objectContaining({ statusCode: 400 })
      )
    }
  )
})

describe('updatePlannedWorkoutForUser publishing', () => {
  it('reports pending publication if the sync throws after a local save', async () => {
    const workout = {
      id: 'w1',
      date: new Date('2026-03-12'),
      externalId: '123',
      syncStatus: 'SYNCED'
    }
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(workout as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValueOnce({
      ...workout,
      title: 'New'
    } as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockRejectedValueOnce(new Error('offline'))
    await expect(
      updatePlannedWorkoutForUser(
        'user-1',
        'w1',
        { title: 'New' },
        { returnPendingOnSyncError: true }
      )
    ).resolves.toMatchObject({ success: true, workout: { title: 'New' }, syncStatus: 'pending' })
  })

  it('takes the event back when the workout is deleted before the save', async () => {
    const { plannedWorkoutRepository } =
      await import('../../../../server/utils/repositories/plannedWorkoutRepository')
    const { updatePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    const { removeReplacedPlannedWorkoutsFromIntervals, syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')
    const { prisma } = await import('../../../../server/utils/db')
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({
      synced: true,
      result: { id: 77 }
    } as any)
    const workout = { id: 'w1', date: new Date('2026-07-13T00:00:00.000Z'), externalId: 'x' }
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(workout as any)
    vi.mocked(plannedWorkoutRepository.update)
      .mockResolvedValueOnce(workout as any)
      .mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'P2025' }))

    await expect(
      updatePlannedWorkoutForUser('user-1', 'w1', { title: 'New' })
    ).rejects.toMatchObject({ statusCode: 404 })

    expect(removeReplacedPlannedWorkoutsFromIntervals).toHaveBeenCalledWith('user-1', [
      { id: 'w1', externalId: '77' }
    ])
  })
})

describe('updatePlannedWorkoutForUser from an old view (CW-1410)', () => {
  const stored = {
    title: 'Endurance ride',
    type: 'Ride',
    id: 'w1',
    category: 'WORKOUT',
    externalId: 'x',
    syncStatus: 'LOCAL_ONLY',
    date: new Date('2026-12-30T00:00:00.000Z'),
    startTime: '07:00',
    durationSec: 3600,
    tss: 60,
    completed: false,
    completionStatus: 'PENDING',
    completedWorkouts: [],
    lastGenerationContext: null,
    structuredWorkout: null,
    structureRevision: 0,
    structureHash: null,
    lastStructureEditSource: null
  }
  const edit = async (body: object, atSave: object = {}) => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(stored as any)
    vi.mocked(plannedWorkoutRepository.update).mockImplementation(
      async (_id, _user, data, beforeUpdate) => {
        const plannedWorkout = {
          ...prisma.plannedWorkout,
          findUniqueOrThrow: async () => ({ ...stored, ...atSave })
        }
        await beforeUpdate?.({ ...stored, ...atSave }, { ...prisma, plannedWorkout } as any)
        return { ...stored, ...data } as any
      }
    )
    return updatePlannedWorkoutForUser('user-1', 'w1', body)
  }

  it.each([
    { date: '2026-12-28', startTime: '09:00', sourceDate: '2026-12-28' },
    { date: '2026-12-31', startTime: '06:00', sourceDate: '2026-12-30', sourceStartTime: '06:00' }
  ])('refuses %j before it writes anything', async (body) => {
    await expect(edit(body)).rejects.toMatchObject({ statusCode: 409 })
    expect(plannedWorkoutRepository.update).not.toHaveBeenCalled()
  })

  const saved = () => vi.mocked(plannedWorkoutRepository.update).mock.calls[0]![2]

  it.each([
    ['the scheduling dialog with another day', { date: '2026-12-31', startTime: '07:00' }],
    ['the scheduling dialog with another time', { date: '2026-12-31', startTime: '18:00' }],
    [
      'the stored values sent back',
      { title: 'Endurance ride ', description: '', type: 'Ride', durationSec: 3600, tss: 60 }
    ]
  ])('leaves a plan session the plan’s after %s (CW-1618)', async (_name, body) => {
    await edit(body)
    expect(saved()).not.toHaveProperty('managedBy')
  })

  it.each([
    { title: 'Tempo ride' },
    { description: 'Easy' },
    { tss: 61 },
    { durationSec: 1800 },
    { fuelingStrategy: 'TRAIN_LOW' }
  ])('makes a session the athlete’s own after %j (CW-1618)', async (body) => {
    await edit(body)
    expect(saved()).toMatchObject({ managedBy: 'USER' })
  })

  it('refuses another day for a completed workout, but not another time (CW-1430)', async () => {
    const done = { completedWorkouts: [{ id: 'a1' }] }
    await expect(edit({ date: '2026-12-29' }, done)).rejects.toMatchObject({
      statusCode: 409,
      message: 'A completed workout cannot be moved to another day.'
    })
    await expect(edit({ date: '2026-12-30', startTime: '09:00' }, done)).resolves.toMatchObject({
      success: true
    })
  })

  it('refuses a change that another one overtakes before the save', async () => {
    const moved = { date: new Date('2026-12-31T00:00:00.000Z') }
    await expect(
      edit({ date: '2026-12-29', sourceDate: '2026-12-30' }, moved)
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it.each([
    ['new steps', { structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] } }],
    ['a new duration', { durationSec: 1800 }]
  ])('keeps the steps and their generation when it refuses %s', async (_name, body) => {
    const moved = { date: new Date('2026-12-31T00:00:00.000Z') }
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(stored as any)
    await expect(edit({ ...body, sourceDate: '2026-12-30' }, moved)).rejects.toMatchObject({
      statusCode: 409
    })
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
    expect(prisma.workoutStructureGenerationRun.updateMany).not.toHaveBeenCalled()

    await edit({ ...body, sourceDate: '2026-12-30' })
    expect(prisma.workoutStructureGenerationRun.updateMany).toHaveBeenCalled()
  })

  it.each([
    { date: '2026-12-28', sourceDate: '2026-12-30', sourceStartTime: '07:00' },
    { date: '2026-12-28' }
  ])('saves %j', async (body) => {
    await expect(edit(body)).resolves.toMatchObject({
      workout: { date: new Date('2026-12-28T00:00:00.000Z') }
    })
  })

  it('saves a cleared start time as none', async () => {
    await edit({ startTime: '' })
    expect(vi.mocked(plannedWorkoutRepository.update).mock.calls[0]![2]).toMatchObject({
      startTime: null
    })
  })

  it('waits for nothing without a connection to Intervals.icu', async () => {
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ success: true, synced: false })
    const published = { ...stored, externalId: '55', syncStatus: 'SYNCED' }
    await edit({})
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(published as any)
    const result = await updatePlannedWorkoutForUser('user-1', 'w1', { startTime: '08:00' })
    expect(result.syncStatus).toBe('local')
  })
})

describe('updatePlannedWorkoutForUser with publishLocal off (CW-1270)', () => {
  const edit = async (workout: object, integration: object | null = { settings: {} }) => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findFirst).mockResolvedValue(integration as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ synced: false } as any)
    const stored = { id: 'w1', date: new Date('2026-07-13T00:00:00.000Z'), ...workout }
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(stored as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValue(stored as any)
    return updatePlannedWorkoutForUser('user-1', 'w1', { title: 'New' }, { publishLocal: false })
  }

  it('sends the change of a published workout to Intervals.icu', async () => {
    const result = await edit({ externalId: '55', syncStatus: 'SYNCED' })
    expect(result.syncStatus).toBe('pending')
    expect(vi.mocked(syncPlannedWorkoutToIntervals).mock.calls[0]![0]).toBe('UPDATE')
  })

  it('stays local when Intervals.icu is no longer connected', async () => {
    const result = await edit({ externalId: '55', syncStatus: 'SYNCED' }, null)
    expect(result.syncStatus).toBe('local')
    expect(syncPlannedWorkoutToIntervals).not.toHaveBeenCalled()
  })

  it('does not publish a workout that is only in Coach Watts', async () => {
    const result = await edit({ externalId: 'ai-1', syncStatus: 'LOCAL_ONLY' })
    expect(result.syncStatus).toBe('local')
    expect(syncPlannedWorkoutToIntervals).not.toHaveBeenCalled()
    expect(plannedWorkoutRepository.update).toHaveBeenCalledOnce()
  })
})

describe('updatePlannedWorkoutForUser with a structured session', () => {
  const step = (durationSeconds: number, extra = {}) => ({
    type: 'Active',
    durationSeconds,
    ...extra
  })
  const structuredWorkout = {
    schemaVersion: 1,
    steps: [step(600), { reps: 2, steps: [step(900), step(600, { type: 'Rest' })] }]
  }
  const edit = async (body: object, workout: object = {}) => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
    const stored = {
      id: 'w1',
      type: 'Ride',
      date: new Date('2026-07-13T00:00:00.000Z'),
      durationSec: 3600,
      tss: 60,
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout,
      ...workout
    }
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(stored as any)
    vi.mocked(plannedWorkoutRepository.update).mockImplementation((async (
      ...[, , , check]: Parameters<typeof plannedWorkoutRepository.update>
    ) => {
      await check?.(stored as any, prisma as any)
      return stored
    }) as any)
    await updatePlannedWorkoutForUser('user-1', 'w1', body)
    return vi.mocked(plannedWorkoutRepository.update).mock.lastCall![2] as any
  }
  const superseded = () =>
    vi.mocked(prisma.workoutStructureGenerationRun.updateMany).mock.calls.length > 0

  it('clears the steps and stops their generation when the sport changes', async () => {
    const data = await edit({ type: 'Run' })
    expect(data).toMatchObject({
      type: 'Run',
      structuredWorkout: Prisma.JsonNull,
      generationRevision: { increment: 1 }
    })
    expect(superseded()).toBe(true)
  })

  it.each([
    [202, 135, 64],
    [192, 128, 128],
    [240, 160, 160]
  ])(
    'regenerates a legacy ride of %i TSS after shortening it',
    async (tss, shortened, regenerated) => {
      const power = { value: 0.8, units: '%' }
      const refs = { ftp: 250, lthr: 0, maxHr: 0, thresholdPace: 0 }
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce(refs as any)
      const data = await edit(
        { durationSec: 7200 },
        {
          durationSec: 10800,
          workIntensity: 0.8,
          tss,
          structuredWorkout: { steps: [step(11340, { power })] }
        }
      )
      expect(data.tss).toBe(shortened)
      const next = { steps: [step(3600, { power })] }
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce({
        ...data,
        type: 'Ride',
        workIntensity: 0.8
      })
      await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'w1',
        source: 'AI_GENERATION',
        structure: next,
        refs,
        fallbackOrder: ['power']
      })
      expect(vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.tss).toBe(regenerated)
      if (tss === 202) expect(data.structuredWorkout.loadRating).toEqual({ tss: shortened, refs })
    }
  )

  it('keeps a zero entered in the load dialog through the next step edit', async () => {
    const data = await edit({ tss: 0 })
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce({
      structuredWorkout,
      ...data,
      type: 'Ride',
      durationSec: 3600
    })
    await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: 'w1',
      source: 'MANUAL_EDIT',
      structure: { steps: [step(1800, { power: { value: 0.8, units: '%' } })] }
    })
    expect(vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.tss).toBe(0)
    expect(data.structuredWorkout).toMatchObject({ ...structuredWorkout, isLoadHandSet: true })
  })

  it('keeps an entered load after steps that come to the same one', async () => {
    const steps = (value: number) => ({
      steps: [step(3600, { power: { value, units: '%' } })]
    })
    let stored: any = {
      type: 'Ride',
      durationSec: 3600,
      tss: 64,
      structuredWorkout: { ...steps(0.8), loadRating: { tss: 64 } }
    }
    stored = { ...stored, ...(await edit({ tss: 100 }, stored)) }
    for (const value of [1, 0.8]) {
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce(stored)
      await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'w1',
        source: 'MANUAL_EDIT',
        structure: steps(value)
      })
      stored = { ...stored, ...vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data }
      expect(stored.tss).toBe(100)
    }
    // Emptying the load lets the steps give it again.
    expect((await edit({ tss: null }, stored)).structuredWorkout).not.toHaveProperty(
      'isLoadHandSet'
    )
  })

  it('keeps the note of an earlier skip when new steps bring their own context', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce({
      type: 'Ride',
      completed: true,
      lastGenerationContext: { wasSkippedBeforeDone: true }
    } as any)
    await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: 'w1',
      source: 'AI_GENERATION',
      structure: { steps: [step(3600)] },
      extra: { lastGenerationContext: { operation: 'generate' } }
    })
    const { data } = vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0]
    expect(data.lastGenerationContext).toEqual({
      operation: 'generate',
      wasSkippedBeforeDone: true
    })
    expect(data.structuredWorkout).not.toHaveProperty('wasSkippedBeforeDone')
  })

  it('does not take the calculated load that a form sends back for an entered one', async () => {
    const rated = { structuredWorkout: { ...structuredWorkout, loadRating: { tss: 60 } } }
    const data = await edit({ durationSec: 1800, tss: 30 }, rated)
    expect(data.structuredWorkout.loadRating.tss).toBe(30)
  })

  it.each([{ tss: 0 }, { durationSec: 1800 }])(
    'applies %j to the steps that are stored by then, not to older ones',
    async (body) => {
      const older = { id: 'w1', type: 'Ride', durationSec: 3600, tss: 60, structureRevision: 1 }
      const newer = { ...older, structureRevision: 2, structuredWorkout: { steps: [step(3600)] } }
      vi.mocked(plannedWorkoutRepository.getById)
        .mockResolvedValueOnce({ ...older, structuredWorkout } as any)
        .mockResolvedValue(newer as any)
      const saved: any[] = []
      vi.mocked(plannedWorkoutRepository.update).mockImplementation((async (
        ...[, , data, check]: Parameters<typeof plannedWorkoutRepository.update>
      ) => {
        await check?.(newer as any, prisma as any)
        saved.push(data)
        return newer
      }) as any)
      await updatePlannedWorkoutForUser('user-1', 'w1', body)
      expect(saved).toHaveLength(1)
      expect(saved[0].structuredWorkout.steps).toEqual([step(body.durationSec ?? 3600)])
    }
  )

  it('marks a zero on the shortened steps when duration changes too', async () => {
    const data = await edit(
      { durationSec: 1800, tss: 0 },
      {
        structuredWorkout: { ...structuredWorkout, loadRating: { tss: 60 } }
      }
    )
    expect(data.structuredWorkout.isLoadHandSet).toBe(true)
    expect(data.structuredWorkout.steps[0].durationSeconds).toBe(300)
  })

  it('stretches the steps to a new duration', async () => {
    const data = await edit({ durationSec: 1800 })
    expect(data).toMatchObject({
      durationSec: 1800,
      tss: 30,
      generationRevision: { increment: 1 },
      structuredWorkout: {
        steps: [step(300), { reps: 2, steps: [step(450), step(300, { type: 'Rest' })] }]
      }
    })
    expect(superseded()).toBe(true)
  })

  it('takes the duration from a rest day only, where 0 is an answer', async () => {
    const rest = { type: 'Rest', structuredWorkout: null }
    expect((await edit({ durationSec: 0 }, rest)).durationSec).toBe(0)
    expect((await edit({ type: 'Rest', durationSec: 0 })).durationSec).toBe(0)
    expect(await edit({ title: 'New' }, rest)).not.toHaveProperty('durationSec')
    expect(await edit({ durationSec: 0 })).not.toHaveProperty('durationSec')
  })

  describe('without steps', () => {
    const ride = {
      type: 'Ride',
      durationSec: 2700,
      tss: 35,
      distanceMeters: 45000,
      workIntensity: 0.8,
      structuredWorkout: null
    }

    it('drops the distance and intensity of the old sport, and keeps duration and load', async () => {
      const data = await edit({ type: 'Run' }, ride)
      expect(data).toMatchObject({ type: 'Run', distanceMeters: null, workIntensity: null })
      expect(data).not.toHaveProperty('durationSec')
      expect(data).not.toHaveProperty('tss')
    })

    it('takes a new intensity, but not the stored one that a form sends back', async () => {
      expect((await edit({ type: 'Run', workIntensity: 0.7 }, ride)).workIntensity).toBe(0.7)
      expect((await edit({ type: 'Run', workIntensity: 0.8 }, ride)).workIntensity).toBeNull()
    })

    it.each([{ type: 'VirtualRide' }, { title: 'New' }])('keeps both with %o', async (body) => {
      const data = await edit(body, ride)
      expect(data).not.toHaveProperty('distanceMeters')
      expect(data).not.toHaveProperty('workIntensity')
    })

    it.each([
      ['the type alone', { type: 'Rest' }],
      ['a form with every field', { type: 'Rest', durationSec: 2700, tss: 35 }]
    ])('leaves no duration and load to a rest day, from %s', async (_name, body) => {
      const cleared = { durationSec: 0, tss: 0, distanceMeters: null, workIntensity: null }
      expect(await edit(body, ride)).toMatchObject(cleared)
      // The same request again after a lost answer
      const rest = { ...ride, type: 'Rest', ...cleared }
      expect(await edit(body, rest)).toMatchObject(cleared)
    })

    it('keeps the values of a rest day that has some of its own', async () => {
      const rest = { ...ride, type: 'Rest', durationSec: 1200, tss: 5, distanceMeters: null }
      const data = await edit({ type: 'Rest', title: 'Stretching', durationSec: 1200 }, rest)
      expect(data.durationSec).toBe(1200)
      expect(data.tss).not.toBe(0)
    })

    it('marks a load given to it, and drops the mark with the load', async () => {
      expect((await edit({ tss: 42 }, ride)).rawJson).toEqual({ coachWattsEnteredLoad: 42 })
      const marked = { ...ride, tss: 42, rawJson: { id: 5, coachWattsEnteredLoad: 42 } }
      expect((await edit({ tss: null }, marked)).rawJson).toEqual({ id: 5 })
    })

    it('does not know the load of a session that replaces a rest day', async () => {
      const rest = { ...ride, type: 'Rest', durationSec: 0, tss: 0 }
      expect((await edit({ type: 'Ride' }, rest)).tss).toBeNull()
      expect((await edit({ type: 'Ride', tss: 50 }, rest)).tss).toBe(50)
    })
  })

  it('drops the intensity and the generation settings of steps of another sport', async () => {
    const stored = { workIntensity: 0.85, lastGenerationSettingsSnapshot: { thresholds: {} } }
    const data = await edit({ type: 'Run', workIntensity: 0.85 }, stored)
    expect(data).toMatchObject({
      workIntensity: null,
      lastGenerationSettingsSnapshot: Prisma.DbNull,
      createdFromSettingsSnapshot: Prisma.DbNull
    })
    expect((await edit({ type: 'Run', workIntensity: 0.6 }, stored)).workIntensity).toBe(0.6)

    const sameSport = await edit({ type: 'VirtualRide', workIntensity: 0.85 }, stored)
    expect(sameSport.workIntensity).toBe(0.85)
    expect(sameSport).not.toHaveProperty('lastGenerationSettingsSnapshot')
  })

  it('leaves no load to a rest day that had steps', async () => {
    expect(await edit({ type: 'Rest' })).toMatchObject({
      durationSec: 0,
      tss: 0,
      structuredWorkout: Prisma.JsonNull
    })
  })

  it('saves a start time so that it sorts, and knows an unpadded one again', async () => {
    expect((await edit({ startTime: '7:30' })).startTime).toBe('07:30')
    expect((await edit({ startTime: '' })).startTime).toBeNull()
    const move = { startTime: '18:00', sourceStartTime: '7:30' }
    expect((await edit(move, { startTime: '07:30' })).startTime).toBe('18:00')
  })

  it('gives a rest day that becomes a session a duration', async () => {
    const rest = { type: 'Rest', durationSec: 0, structuredWorkout: null }
    expect((await edit({ type: 'Ride' }, rest)).durationSec).toBe(3600)
    expect((await edit({ type: 'Ride', durationSec: 0 }, rest)).durationSec).toBe(3600)
    expect((await edit({ type: 'Ride', durationSec: 1800 }, rest)).durationSec).toBe(1800)
    expect(await edit({ type: 'Note' }, rest)).not.toHaveProperty('durationSec')
  })

  it.each([
    ['', 3600],
    [' that they have already', 7200]
  ])('stretches the rating of a calculated load to a duration%s', async (_name, durationSec) => {
    const loadRating = { tss: 60, refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 } }
    const data = await edit(
      { durationSec: durationSec === 3600 ? 1800 : 3600 },
      { durationSec, structuredWorkout: { ...structuredWorkout, loadRating } }
    )
    expect(data.tss).toBe(30)
    expect(data.structuredWorkout.loadRating).toEqual({ ...loadRating, tss: 30 })
  })

  it.each([
    ['the same values', { type: 'Ride', durationSec: 3600, title: 'New' }, false],
    ['a form of the same sport', { type: 'VirtualRide' }, false],
    ['a duration that the steps have already', { duration_minutes: 60 }, true, 3000]
  ])('keeps the steps with %s', async (_name, body, stops, durationSec = 3600) => {
    const data = await edit(body, { durationSec })
    expect(data).not.toHaveProperty('structuredWorkout')
    expect(superseded()).toBe(stops)
  })

  it.each([
    ['Ride', 'Cycling'],
    ['Cycling', 'Ride'],
    ['Run', 'Easy jog'],
    ['WeightTraining', 'Strength'],
    ['NordicSki', 'Nordic Ski'],
    ['', 'Ride'],
    [null, 'Run'],
    ['Active Recovery', 'Ride'],
    ['Ride', 'Active Recovery']
  ])('keeps the steps when the type goes from %s to %s', async (from, to) => {
    expect(await edit({ type: to }, { type: from })).not.toHaveProperty('structuredWorkout')
    expect(superseded()).toBe(false)
  })

  it.each([
    ['Cycling', 'Running'],
    ['Ride', 'Rowing'],
    ['Ride', 'Rest'],
    ['Rowing', 'Hike'],
    ['Run', 'Hike']
  ])('clears the steps when the type goes from %s to %s', async (from, to) => {
    expect(await edit({ type: to }, { type: from })).toMatchObject({
      structuredWorkout: Prisma.JsonNull
    })
  })

  it('scales load and distance by the planned duration, the steps by their own total', async () => {
    const data = await edit(
      { durationSec: 5400 },
      { durationSec: 2700, tss: 40, distanceMeters: 20000 }
    )
    expect(data).toMatchObject({ tss: 80, distanceMeters: 40000 })
    expect(data.structuredWorkout.steps[0]).toEqual(step(900))
    // The steps fit already, the load does not
    const fitting = await edit({ durationSec: 3600 }, { durationSec: 1800, tss: 30 })
    expect(fitting).not.toHaveProperty('structuredWorkout')
    expect(fitting.tss).toBe(60)
    expect((await edit({ durationSec: 1800, tss: 45 })).tss).toBe(45)
  })

  it('updates the strength rating when a calculated session is lengthened', async () => {
    const loadRating = { tss: 30, refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 } }
    const data = await edit(
      { durationSec: 3600 },
      {
        type: 'WeightTraining',
        structuredWorkout: { exercises: [{ name: 'Squat', sets: 2, reps: 10 }], loadRating },
        durationSec: 2700,
        tss: 30
      }
    )
    expect(data.tss).toBe(40)
    expect(data.structuredWorkout.loadRating).toEqual({ ...loadRating, tss: 40 })
  })

  it('keeps an override that happens to match the old sets-only estimate', async () => {
    const data = await edit(
      { durationSec: 3600 },
      {
        type: 'WeightTraining',
        structuredWorkout: {
          exercises: [{ name: 'Squat', sets: 2, reps: 10 }],
          loadRating: { tss: 30 }
        },
        durationSec: 2700,
        tss: 3
      }
    )
    expect(data).not.toHaveProperty('tss')
    expect(data.structuredWorkout.loadRating.tss).toBe(40)
  })

  it('rates a strength session by its new duration unless its load was chosen', async () => {
    const strength = { exercises: [{ name: 'Squat', sets: 2, reps: 10 }] }
    const session = { type: 'WeightTraining', structuredWorkout: strength, durationSec: 2700 }
    // 2 sets come to 4 minutes, which the load used to be rated by: 3 TSS.
    for (const tss of [30, 3]) {
      const data = await edit({ durationSec: 3600 }, { ...session, tss })
      expect(data).toMatchObject({ tss: 40, workIntensity: 0.63 })
      expect(data).not.toHaveProperty('structuredWorkout')
    }
    expect(await edit({ durationSec: 3600 }, { ...session, tss: 55 })).not.toHaveProperty('tss')
  })

  describe('while its steps are being generated', () => {
    const run = {
      mode: 'generate',
      source: 'block',
      requestSnapshot: null,
      startedAt: null,
      createdAt: new Date()
    }
    const editDuring = async (
      body: object,
      active: object | null,
      workout: object = {},
      options?: object
    ) => {
      vi.mocked(prisma.workoutStructureGenerationRun.findFirst).mockResolvedValue(active as any)
      vi.mocked(restartStructureGeneration).mockClear()
      const stored = {
        id: 'w1',
        type: 'Ride',
        date: new Date('2026-07-13T00:00:00.000Z'),
        durationSec: 3600,
        syncStatus: 'LOCAL_ONLY',
        structureRevision: 4,
        ...workout
      }
      vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(stored as any)
      vi.mocked(plannedWorkoutRepository.update).mockResolvedValue({ ...stored, ...body } as any)
      await updatePlannedWorkoutForUser('user-1', 'w1', body, options)
      return vi.mocked(restartStructureGeneration).mock.calls
    }

    it('generates them again for the new values', async () => {
      expect(await editDuring({ durationSec: 1800 }, run)).toEqual([
        [
          {
            userId: 'user-1',
            plannedWorkoutId: 'w1',
            structureRevision: 4,
            run,
            keepOverrides: true
          }
        ]
      ])
      expect(await editDuring({ type: 'Run' }, run)).toMatchObject([[{ keepOverrides: false }]])
    })

    it('starts them after the edit itself is published, also when that fails', async () => {
      let publishedFirst = false
      vi.mocked(restartStructureGeneration).mockImplementationOnce(async () => {
        publishedFirst = vi.mocked(syncPlannedWorkoutToIntervals).mock.calls.length > 0
      })
      vi.mocked(syncPlannedWorkoutToIntervals).mockClear()
      vi.mocked(syncPlannedWorkoutToIntervals).mockRejectedValueOnce(new Error('offline'))
      await expect(
        editDuring({ durationSec: 1800 }, run, { syncStatus: 'SYNCED', externalId: '55' })
      ).rejects.toThrow('offline')
      expect(restartStructureGeneration).toHaveBeenCalledOnce()
      expect(publishedFirst).toBe(true)
    })

    it.each([
      ['no run is active', { durationSec: 1800 }, null],
      ['the run timed out', { durationSec: 1800 }, { ...run, createdAt: new Date(0) }],
      ['the edit changes neither sport nor duration', { title: 'New' }, run],
      ['it becomes a rest day', { type: 'Rest' }, run],
      [
        'steps were only being adjusted',
        { durationSec: 1800 },
        { ...run, mode: 'adjust' },
        { structuredWorkout }
      ],
      ['the caller generates them itself', { type: 'Run' }, run, {}, { restartGeneration: false }]
    ])('does not when %s', async (_name, body, active, workout = {}, options?: object) => {
      expect(await editDuring(body, active, workout, options)).toEqual([])
    })
  })

  it('leaves exercises as they are for a new duration', async () => {
    const data = await edit(
      { durationSec: 1800 },
      { type: 'WeightTraining', structuredWorkout: { exercises: [{ name: 'Squat', sets: 3 }] } }
    )
    expect(data).not.toHaveProperty('structuredWorkout')
  })
})

describe('the duration of a workout that gets new steps', () => {
  const stored = { id: 'w1', type: 'Run', date: new Date('2026-07-19'), durationSec: 3600 }
  const save = async (structuredWorkout: object, body: object = {}) => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(stored as any)
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(stored as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValue(stored as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    vi.mocked(prisma.plannedWorkout.update).mockClear()
    await updatePlannedWorkoutForUser('user-1', 'w1', { structuredWorkout, ...body })
    return vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.durationSec
  }
  const steps = [
    { type: 'Active', durationSeconds: 1500, heartRate: { value: 0.8, units: 'LTHR' } }
  ]

  it.each([
    ['is that of the steps', { steps }, {}, 1500],
    ['is the one sent with them', { steps }, { durationSec: 1800 }, 1800],
    [
      'stays when a step has only a distance',
      { steps: [...steps, { type: 'Active', distance: 1000 }] },
      {},
      3600
    ],
    ['stays for exercises', { exercises: [{ name: 'Squat', sets: 3, reps: '5' }] }, {}, 3600]
  ])('%s', async (_name, structure, body, expected) => {
    expect(await save(structure, body)).toBe(expected)
  })
})

describe('takeOverPlannedWorkout (CW-1270)', () => {
  it('makes a plan workout the athlete’s own and keeps its event', async () => {
    vi.clearAllMocks()
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce({
      id: 'w1',
      externalId: '55',
      managedBy: 'COACH_WATTS'
    } as any)
    await takeOverPlannedWorkout('user-1', 'w1')
    expect(plannedWorkoutRepository.update).toHaveBeenCalledWith('w1', 'user-1', {
      managedBy: 'USER',
      publishTargets: { externalId: '55' }
    })

    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValueOnce({ managedBy: 'USER' } as any)
    await takeOverPlannedWorkout('user-1', 'w1')
    expect(plannedWorkoutRepository.update).toHaveBeenCalledOnce()
  })
})

/** The days whose stored targets were refreshed. */
const refreshedDays = () =>
  vi
    .mocked(metabolicService.calculateFuelingPlanForDate)
    .mock.calls.map(([, date]) => date.toISOString().slice(0, 10))

describe('fueling after a change of planned workouts (CW-1420)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-10T12:00:00Z') })
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
  })

  const withLoadingDays = ['2026-07-11', '2026-07-12', '2026-07-13', '2026-07-14']

  it('refreshes the days that load for a new workout', async () => {
    vi.mocked(plannedWorkoutRepository.create).mockResolvedValue({ id: 'w1' } as any)
    await createPlannedWorkoutForUser('user-1', {
      title: 'Long ride',
      date: '2026-07-14',
      type: 'Ride',
      durationSec: 18000
    } as any)
    expect(refreshedDays()).toEqual(withLoadingDays)
  })

  it('refreshes the days that loaded for a deleted workout', async () => {
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue({
      id: 'w1',
      date: new Date('2026-07-14T00:00:00Z')
    } as any)
    await deletePlannedWorkoutForUser('user-1', 'w1')
    expect(refreshedDays()).toEqual(withLoadingDays)
  })
})

describe('updatePlannedWorkoutForUser fueling', () => {
  const monday = new Date('2026-07-13T00:00:00.000Z')
  const tuesday = new Date('2026-07-14T00:00:00.000Z')

  async function update(body: Record<string, unknown>, date = monday, tracking = true) {
    const { plannedWorkoutRepository } =
      await import('../../../../server/utils/repositories/plannedWorkoutRepository')
    const { updatePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    const { syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ synced: false } as any)
    const workout = { id: 'w1', date: monday, externalId: 'x', syncStatus: 'LOCAL_ONLY' }
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(workout as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValue({ ...workout, date } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(tracking)

    await updatePlannedWorkoutForUser('user-1', 'w1', body)

    return refreshedDays()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-12T12:00:00Z') })
  })
  afterEach(() => vi.useRealTimers())

  it('regenerates both days, and those that load for them, once when a workout moves', async () => {
    expect(await update({ date: '2026-07-14' }, tuesday)).toEqual([
      '2026-07-12',
      '2026-07-13',
      '2026-07-14'
    ])
  })

  it('still regenerates the other day when one fails', async () => {
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockRejectedValueOnce(new Error('x'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await update({ date: '2026-07-14' }, tuesday)).toHaveLength(3)
    expect(logged).toHaveBeenCalledWith(expect.any(String), new Error('x'))
    logged.mockRestore()
  })

  it('regenerates once when the day is unchanged', async () => {
    expect(await update({ date: '2026-07-13' })).toEqual(['2026-07-12', '2026-07-13'])
  })

  it('does not regenerate with nutrition tracking off', async () => {
    expect(await update({ date: '2026-07-14' }, tuesday, false)).toEqual([])
  })
})

describe('movePlannedWorkoutForUser fueling', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-12T12:00:00Z') })
  })
  afterEach(() => vi.useRealTimers())

  it('regenerates the source and target days after a calendar move', async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../server/utils/db')
    const { movePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    const monday = new Date('2026-07-13T00:00:00.000Z')
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) =>
      fn({
        $queryRaw: vi.fn(),
        integration: { findFirst: vi.fn() },
        plannedWorkout: {
          update: vi.fn(),
          findMany: vi.fn(async () => [{ id: 'w1', date: monday, completedWorkouts: [] }])
        }
      })
    )

    await movePlannedWorkoutForUser('user-1', 'w1', '2026-07-14T00:00:00.000Z')

    expect(refreshedDays()).toEqual(['2026-07-12', '2026-07-13', '2026-07-14'])
  })
})

describe('queueMovedPlannedWorkouts', () => {
  const date = new Date('2026-07-14T00:00:00.000Z')
  const setup = async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../server/utils/db')
    const { queueSyncOperation } = await import('../../../../server/utils/intervals-sync')
    const { dispatchTask } = await import('../../../../server/utils/task-dispatcher')
    const { queueMovedPlannedWorkouts } =
      await import('../../../../server/utils/planned-workout-service')
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'w1', externalId: '101', date, title: 'One', structureRevision: 3 },
      { id: 'w2', externalId: '102', date, title: 'Two', structureRevision: 0 }
    ] as any)
    return { prisma, queueSyncOperation, dispatchTask, queueMovedPlannedWorkouts }
  }

  it('replaces older queued updates and starts the queue', async () => {
    const { prisma, queueSyncOperation, dispatchTask, queueMovedPlannedWorkouts } = await setup()

    await queueMovedPlannedWorkouts('user-1', ['w1', 'w2'])

    expect(vi.mocked(prisma.syncQueue.updateMany).mock.calls[0]![0]).toMatchObject({
      where: { entityId: { in: ['w1', 'w2'] }, operation: 'UPDATE', status: 'PENDING' },
      data: { status: 'SUPERSEDED' }
    })
    // An edit saved after the workouts were read has queued a newer revision.
    expect(vi.mocked(prisma.syncQueue.updateMany).mock.calls[0]![0].where!.OR).toEqual([
      { structureRevision: null },
      { entityId: 'w1', structureRevision: { lte: 3 } },
      { entityId: 'w2', structureRevision: { lte: 0 } }
    ])
    expect(queueSyncOperation).toHaveBeenCalledTimes(2)
    expect(vi.mocked(queueSyncOperation).mock.calls[0]![0]).toMatchObject({
      entityId: 'w1',
      operation: 'UPDATE',
      structureRevision: 3,
      payload: { externalId: '101', date, title: 'One' }
    })
    expect(dispatchTask).toHaveBeenCalledWith('process-sync-queue', {})
  })

  it('marks a workout that cannot be queued and continues with the others', async () => {
    const { prisma, queueSyncOperation, dispatchTask, queueMovedPlannedWorkouts } = await setup()
    vi.mocked(queueSyncOperation).mockRejectedValueOnce(new Error('x'))
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('dispatch down'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(queueMovedPlannedWorkouts('user-1', ['w1', 'w2'])).resolves.toBeUndefined()

    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: 'w1' },
      data: expect.objectContaining({ syncStatus: 'FAILED' })
    })
    expect(queueSyncOperation).toHaveBeenCalledTimes(2)
    logged.mockRestore()
  })
})

describe('movePlannedWorkoutForUser sync', () => {
  const monday = new Date('2026-07-13T00:00:00.000Z')
  const move = async (options: { settings?: any; date?: string } = {}) => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../server/utils/db')
    const { isIntervalsEventId } = await import('../../../../server/utils/intervals')
    const { queueSyncOperation } = await import('../../../../server/utils/intervals-sync')
    const { movePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    vi.mocked(isIntervalsEventId).mockImplementation(((id: string) => /^\d+$/.test(id)) as any)
    const day = new Date(`${options.date ?? '2026-07-14'}T00:00:00.000Z`)
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({
      settings: options.settings ?? {}
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'w1', externalId: '101', title: 'One' }
    ] as any)
    const tx = {
      $queryRaw: vi.fn(),
      integration: prisma.integration,
      event: { findMany: vi.fn(async () => []) },
      plannedWorkout: {
        update: vi.fn(),
        updateMany: vi.fn(),
        findMany: vi.fn(async () => [
          { id: 'w1', externalId: '101', date: monday, completedWorkouts: [] },
          { id: 'w2', externalId: 'ai_gen_2', date: day, completedWorkouts: [] }
        ])
      }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(tx))
    await movePlannedWorkoutForUser('user-1', 'w1', options.date ?? '2026-07-14', 'w2')
    vi.mocked(isIntervalsEventId).mockImplementation((() => false) as any)
    return { tx, queueSyncOperation }
  }

  it('marks and queues the published workouts of a move', async () => {
    const { tx, queueSyncOperation } = await move()
    expect(tx.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['w1', 'w2'] }, userId: 'user-1' } })
    )
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ['w1'] } },
      data: { syncStatus: 'PENDING', modifiedLocally: true }
    })
    expect(queueSyncOperation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ entityId: 'w1', operation: 'UPDATE' })
    )
  })

  it('marks a move but queues nothing when sync is off', async () => {
    const { tx, queueSyncOperation } = await move({ settings: { importPlannedWorkouts: false } })
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ['w1'] } },
      data: { syncStatus: 'PENDING', modifiedLocally: true }
    })
    expect(queueSyncOperation).not.toHaveBeenCalled()
  })

  it('only writes dates when the day is unchanged', async () => {
    const { tx, queueSyncOperation } = await move({ date: '2026-07-13' })
    expect(tx.plannedWorkout.update).toHaveBeenCalled()
    expect(tx.plannedWorkout.updateMany).not.toHaveBeenCalled()
    expect(queueSyncOperation).not.toHaveBeenCalled()
  })
})

describe('createPlannedWorkoutForUser rest days (CW-1272)', () => {
  const create = async (
    body: Record<string, unknown>,
    options?: { publish?: boolean; keepTss?: boolean; isFromTemplate?: boolean }
  ) => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ success: true, synced: true })
    vi.mocked(plannedWorkoutRepository.create).mockResolvedValue({ id: 'w1' } as any)
    await createPlannedWorkoutForUser(
      'user-1',
      { date: '2026-07-13', title: 'Day', startTime: '06:00', ...body },
      options
    )
    return vi.mocked(plannedWorkoutRepository.create).mock.calls[0]![0] as any
  }

  it.each([
    ['a rest day of no time', { type: 'Rest', durationSec: 0 }, 0],
    ['a note of no time', { type: 'Note', durationSec: 0 }, 0],
    ['a rest day without a duration', { type: 'Rest' }, 0],
    ['a note without a duration', { type: 'Note' }, 0],
    ['a ride without a duration', { type: 'Ride' }, 3600],
    ['a ride of no time', { type: 'Ride', durationSec: 0 }, 3600]
  ])('saves %s', async (_name, body, durationSec) => {
    expect((await create(body)).durationSec).toBe(durationSec)
  })

  it.each([
    [{ keepTss: true }, 85],
    [undefined, 49]
  ])('saves the TSS of a structured workout with options %j', async (options, tss) => {
    const structuredWorkout = {
      steps: [
        { type: 'Active', durationSeconds: 3600, power: { value: 0.7, units: '%' }, name: 'Steady' }
      ]
    }

    const saved = await create({ type: 'Ride', tss: 85, structuredWorkout }, options)

    expect(saved.tss).toBeCloseTo(tss, 0)
  })

  describe('from a library session', () => {
    const hour = (power: { value: number; units: string }) => ({
      steps: [{ type: 'Active', durationSeconds: 3600, power, name: 'Steady' }]
    })
    const schedule = async (
      tss: number,
      structuredWorkout: unknown,
      workIntensity?: number,
      powerZones?: unknown[]
    ) => {
      vi.mocked(prisma.workoutTemplate.findUnique).mockResolvedValue({ userId: 'coach-1' } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation(
        async (userId: string) => ({ ftp: userId === 'coach-1' ? 250 : 200, powerZones }) as any
      )
      return await create({
        type: 'Ride',
        tss,
        workIntensity,
        structuredWorkout,
        libraryTemplateId: 't1'
      })
    }

    it('keeps a TSS entered by hand', async () => {
      expect((await schedule(90, hour({ value: 0.8, units: '%' }))).tss).toBe(90)
    })

    it('keeps a TSS entered by hand over the intensity of the steps', async () => {
      expect((await schedule(90, hour({ value: 0.8, units: '%' }), 0.8)).tss).toBe(90)
    })

    it("calculates a zone target with the athlete's own zones", async () => {
      const powerZones = [
        { min: 0, max: 139 },
        { min: 140, max: 180 }
      ]
      expect(
        (await schedule(42, hour({ value: 2, units: 'power_zone' }), 0.65, powerZones)).tss
      ).toBe(64)
    })

    it('keeps a TSS marked as entered by hand, whatever the steps come to', async () => {
      const steps = { ...hour({ value: 200, units: 'W' }), isLoadHandSet: true }
      expect((await schedule(64, steps, 0.8)).tss).toBe(64)
    })

    it('keeps a TSS of 0 only when it is marked as entered by hand', async () => {
      const steps = hour({ value: 200, units: 'W' })
      expect((await schedule(0, { ...steps, isLoadHandSet: true })).tss).toBe(0)
      expect((await schedule(0, steps)).tss).toBe(100)
    })

    it('calculates a TSS again that came from thresholds nobody has any more', async () => {
      // 200 W was 44 TSS at an FTP of 300; now the athlete has 200 and the coach 250.
      expect((await schedule(44, hour({ value: 200, units: 'W' }), 0.67)).tss).toBe(100)
    })

    it('calculates a TSS again that belongs to steps edited since', async () => {
      expect((await schedule(122, hour({ value: 0.8, units: '%' }), 0.9)).tss).toBe(64)
    })

    it("calculates the coach's calculated TSS again for the athlete's FTP", async () => {
      // 200 W is 64 TSS at the coach's FTP of 250 and 100 at the athlete's 200.
      expect((await schedule(64, hour({ value: 200, units: 'W' }))).tss).toBe(100)
    })
  })

  it.each([
    [220, 94],
    [0, 96]
  ])('rates the known 55 minutes at the receiver’s FTP with source LTHR %i', async (lthr, tss) => {
    const { adaptStructuredWorkout, createZoneProfileSnapshot } =
      await import('../../../../shared/structured-workout-contract')
    const structuredWorkout = adaptStructuredWorkout(
      {
        steps: [
          { type: 'Active', durationSeconds: 3300, power: { value: 200, units: 'w' } },
          {
            reps: 5,
            steps: [
              { type: 'Active', durationSeconds: 60, heartRate: { value: 110, units: 'bpm' } }
            ]
          }
        ]
      },
      { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot({ ftp: 250, lthr }) }
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: 200 } as any)
    const result = await create(
      { type: 'Ride', tss: 62, workIntensity: 0.79, structuredWorkout },
      { publish: false }
    )
    expect(result).toMatchObject({ tss, workIntensity: Number(Math.sqrt(tss! / 100).toFixed(2)) })
  })

  it('derives intensity from a TSS without an intensity or receiver thresholds', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    const target = { power: { value: 225, units: 'w' }, type: 'Active', durationSeconds: 2750 }
    const result = await create(
      {
        type: 'Ride',
        durationSec: 2750,
        tss: 101,
        workIntensity: null,
        structuredWorkout: { steps: [target] }
      },
      { publish: false }
    )
    expect(result).toMatchObject({ tss: 101, workIntensity: 1.15 })
  })

  it('keeps a known load when the absolute target also has an RPE cue', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    const target = {
      power: { value: 200, units: 'w' },
      rpe: 5,
      type: 'Active',
      durationSeconds: 3600
    }
    const result = await create(
      { type: 'Ride', tss: 64, workIntensity: 0.8, structuredWorkout: { steps: [target] } },
      { publish: false }
    )
    expect(result).toMatchObject({ tss: 64, workIntensity: 0.8 })
  })

  it('keeps the rated load for a coach assignment or applied plan without an FTP', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    const target = { power: { value: 200, units: 'w' }, type: 'Active', durationSeconds: 3600 }
    const ride = {
      type: 'Ride',
      tss: 64,
      workIntensity: 0.8,
      structuredWorkout: { steps: [target] }
    }
    for (const keepTss of [true, false]) {
      const result = await create(ride, { keepTss, publish: false })
      expect(result).toMatchObject({ tss: 64, workIntensity: 0.8 })
    }
  })

  it('schedules nested pace targets with the receiving athlete’s threshold and zones', async () => {
    const { adaptStructuredWorkout, createZoneProfileSnapshot } =
      await import('../../../../shared/structured-workout-contract')
    const pace = (value: number, units: string) => ({
      type: 'Active',
      durationSeconds: 120,
      pace: { value, units }
    })
    const steps = [pace(0.8, 'Pace'), pace(1, 'pace_zone'), pace(3, 'm/s')]
    const source = adaptStructuredWorkout(
      { steps: [{ reps: 2, steps }] },
      {
        source: 'TEMPLATE',
        zoneProfileSnapshot: createZoneProfileSnapshot({
          thresholdPace: 5,
          paceZones: [{ min: 3, max: 4 }]
        })
      }
    )!
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      thresholdPace: 4,
      paceZones: [{ min: 2, max: 3 }]
    } as any)
    const saved = await create({ type: 'Run', structuredWorkout: source }, { publish: false })
    expect(saved.structuredWorkout.steps[0].steps.map((s: any) => s.pace.rangeMps)).toEqual([
      { min: 3.2, max: 3.2 },
      { min: 2, max: 3 },
      { min: 3, max: 3 }
    ])
    expect(saved.structuredWorkout.zoneProfileSnapshot.pace.thresholdMps).toBe(4)
    expect(source.steps[0].steps[0].pace.rangeMps.min).toBe(4)
  })

  it('times a distance from the library at the athlete’s own pace (CW-1618)', async () => {
    const { adaptStructuredWorkout, createZoneProfileSnapshot } =
      await import('../../../../shared/structured-workout-contract')
    const step = {
      type: 'Active',
      distance: 1000,
      prescribedBy: 'distance',
      pace: {
        metric: 'pace',
        kind: 'relative',
        relativeToThreshold: { min: 0.8, max: 0.8 },
        rangeMps: { min: 3.2, max: 3.2 }
      }
    }
    const structuredWorkout = adaptStructuredWorkout(
      { steps: [step] },
      { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot({ thresholdPace: 4 }) }
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      thresholdPace: 5
    } as any)
    const schedule = (durationSec: number) =>
      create(
        { type: 'Run', libraryTemplateId: 'template-1', durationSec, structuredWorkout },
        { publish: false }
      )
    expect((await schedule(313)).durationSec).toBe(250)
    expect((await schedule(600)).durationSec).toBe(600)

    // An applied plan does the same. A session of one's own keeps the duration it is sent with.
    const session = { type: 'Run', durationSec: 313, structuredWorkout }
    const applied = await create(session, { publish: false, isFromTemplate: true })
    expect(applied.durationSec).toBe(250)
    expect((await create(session, { publish: false })).durationSec).toBe(313)
  })

  it('keeps a copied distance unless the steps prescribe their own', async () => {
    const ride = { type: 'Ride', durationSec: 3600, distanceMeters: 31000 }
    const schedule = (step?: object) =>
      create(
        { ...ride, structuredWorkout: step && { steps: [{ type: 'Active', ...step }] } },
        { publish: false }
      )
    expect((await schedule()).distanceMeters).toBe(31000)
    expect((await schedule({ durationSeconds: 3600 })).distanceMeters).toBe(31000)
    expect((await schedule({ distance: 30000 })).distanceMeters).toBe(30000)
  })

  it('keeps an explicit zero when applying a plan with structured steps', async () => {
    const structuredWorkout = {
      isLoadHandSet: true,
      steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.7, units: '%' } }]
    }
    const saved = await create(
      { type: 'Ride', tss: 0, structuredWorkout },
      { keepTss: true, publish: false }
    )
    expect(saved).toMatchObject({ tss: 0, structuredWorkout: { isLoadHandSet: true } })
  })

  it('keeps a workout off Intervals.icu when asked to', async () => {
    const saved = await create({ type: 'Rest', durationSec: 0 }, { publish: false })

    expect(syncPlannedWorkoutToIntervals).not.toHaveBeenCalled()
    expect(saved.syncStatus).toBe('LOCAL_ONLY')
  })
})

describe('movePlannedWorkoutForUser swap (CW-1272)', () => {
  const monday = new Date('2026-07-13T00:00:00.000Z')
  const tuesday = new Date('2026-07-14T00:00:00.000Z')
  const move = async (
    targetWorkoutId?: string,
    target: Record<string, unknown> = {},
    source: Record<string, unknown> = {},
    sourceDate?: string,
    coveringWeek: { id: string } | null = null
  ) => {
    vi.clearAllMocks()
    const { movePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    const rows: Record<string, any> = {
      w1: { id: 'w1', userId: 'user-1', date: monday, completedWorkouts: [], ...source },
      w2: { id: 'w2', userId: 'user-1', date: tuesday, completedWorkouts: [], ...target }
    }
    const update = vi.fn()
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) =>
      fn({
        $queryRaw: vi.fn(),
        integration: { findFirst: vi.fn() },
        trainingWeek: {
          findUnique: vi.fn(async () => ({
            block: { trainingPlanId: 'plan-1', plan: { isTemplate: false } }
          })),
          findFirst: vi.fn(async () => coveringWeek)
        },
        plannedWorkout: {
          update,
          findMany: vi.fn(async ({ where }: any) =>
            Object.values(rows).filter(
              (row) => where.id.in.includes(row.id) && row.userId === where.userId
            )
          )
        }
      })
    )
    const result = movePlannedWorkoutForUser(
      'user-1',
      'w1',
      '2026-07-14',
      targetWorkoutId,
      sourceDate
    )
    return { result, update }
  }

  it('moves without touching other workouts of the day', async () => {
    const { result, update } = await move()

    await expect(result).resolves.toEqual({ success: true })
    expect(update.mock.calls).toEqual([[{ where: { id: 'w1' }, data: { date: tuesday } }]])
    expect(prisma.plannedWorkout.findFirst).not.toHaveBeenCalled()
  })

  it('swaps with the chosen workout', async () => {
    const { result, update } = await move('w2')

    await expect(result).resolves.toEqual({ success: true })
    expect(update.mock.calls).toEqual([
      [{ where: { id: 'w2' }, data: { date: monday } }],
      [{ where: { id: 'w1' }, data: { date: tuesday } }]
    ])
    expect(publishActivityEvent).toHaveBeenCalledExactlyOnceWith('user-1', {
      scope: 'calendar',
      entityType: 'bulk',
      reason: 'bulk_changed'
    })
  })

  it('puts a workout into the week it is moved to', async () => {
    const source = { trainingWeekId: 'week-1', managedBy: 'COACH_WATTS' }
    const { result, update } = await move(undefined, {}, source, undefined, { id: 'week-2' })

    await result
    expect(update.mock.calls[0]![0].data).toEqual({
      date: tuesday,
      trainingWeek: { connect: { id: 'week-2' } }
    })
  })

  it('hands a workout moved out of its plan to the athlete', async () => {
    const source = { trainingWeekId: 'week-1', managedBy: 'COACH_WATTS' }
    const { result, update } = await move(undefined, {}, source)

    await result
    expect(update.mock.calls[0]![0].data).toEqual({
      date: tuesday,
      trainingWeek: { disconnect: true },
      managedBy: 'USER'
    })
  })

  it('refuses a move of a workout that has left the day the athlete saw it on', async () => {
    const { result, update } = await move(undefined, {}, {}, '2026-07-10')

    await expect(result).rejects.toMatchObject({ statusCode: 409 })
    expect(update).not.toHaveBeenCalled()
  })

  it('plans skipped workouts again on their new day', async () => {
    const skipped = { completionStatus: 'SKIPPED' }
    const { result, update } = await move('w2', skipped, skipped)

    await result
    expect(update.mock.calls.map(([args]) => args.data)).toEqual([
      { date: monday, completionStatus: 'PENDING' },
      { date: tuesday, completionStatus: 'PENDING' }
    ])
  })

  it.each([
    ['a target of another athlete', 404, { userId: 'user-2' }, {}],
    ['a target that left the day', 409, { date: monday }, {}],
    ['a completed target', 409, { completed: true }, {}],
    ['a target with an activity', 409, { completedWorkouts: [{ id: 'a1' }] }, {}],
    ['a completed source', 409, {}, { completionStatus: 'COMPLETED' }]
  ])('refuses %s', async (_name, statusCode, target, source) => {
    const { result, update } = await move('w2', target, source)

    await expect(result).rejects.toMatchObject({ statusCode })
    expect(update).not.toHaveBeenCalled()
  })
})
