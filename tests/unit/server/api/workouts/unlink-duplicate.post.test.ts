import { beforeEach, describe, expect, it, vi } from 'vitest'

import unlinkDuplicateHandler from '../../../../../server/api/workouts/[id]/unlink-duplicate.post'
import mergeHandler from '../../../../../server/api/workouts/merge.post'
import promoteHandler from '../../../../../server/api/workouts/[id]/promote.post'
import { calculateWorkoutStress } from '../../../../../server/utils/calculate-workout-stress'
import { prisma } from '../../../../../server/utils/db'
import { USER_LOCK_TRANSACTION } from '../../../../../server/utils/user-lock'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { deduplicationService } from '../../../../../server/utils/services/deduplicationService'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

const { backfilledAt, clearedAt } = vi.hoisted(() => ({
  backfilledAt: new Date('2026-01-01'),
  clearedAt: new Date('2026-03-01')
}))
// Hoisted so the globals exist when the handler modules are evaluated.
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('recalculateStressAfterDate', async () => {})
  return { workouts: [] as any[], plans: {} as Record<string, any> }
})

vi.mock('@trigger.dev/sdk/v3', () => ({ logger: { log: vi.fn(), warn: vi.fn() } }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(async () => {}),
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'run-1' }))
}))
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((clause: any) => matches(row, clause))
      if (value?.in) return value.in.includes(row[key])
      if (value?.notIn) return !value.notIn.includes(row[key])
      if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not
      return row[key] === value
    })
  const client: any = {
    $queryRaw: async () => [],
    plannedWorkout: {
      findFirst: async ({ where }: any) => ({
        id: where.id,
        type: 'Ride',
        title: 'Ride',
        completionStatus: db.plans[where.id]
      }),
      update: async ({ where, data }: any) => {
        db.plans[where.id] = data.completionStatus
      },
      updateMany: async ({ where, data }: any) => {
        db.plans[where.id] = data.completionStatus
      }
    },
    workout: {
      updateManyAndReturn: async ({ where, data }: any) =>
        db.workouts.filter((w) => matches(w, where)).map((w) => Object.assign(w, data)),
      count: async ({ where }: any) => db.workouts.filter((w) => matches(w, where)).length,
      findFirst: async ({ where }: any) => {
        const row = db.workouts.find((w) => matches(w, where))
        return row ? { ...row } : null
      },
      findMany: async ({ where }: any) =>
        db.workouts.filter((w) => matches(w, where)).map((w) => ({ ...w })),
      update: async ({ where, data }: any) => {
        const { separatedFromIds, ...rest } = data
        const row = db.workouts.find((w) => w.id === where.id)!
        Object.assign(row, rest, separatedFromIds && { separatedFromIds: separatedFromIds.set })
      },
      updateMany: async ({ where, data }: any) =>
        db.workouts.filter((w) => matches(w, where)).forEach((w) => Object.assign(w, data))
    },
    personalBest: { updateMany: async () => ({ count: 0 }), findMany: async () => [] },
    user: {
      findUnique: async () => ({ personalBestsBackfilledAt: backfilledAt }),
      update: async () => ({ updatedAt: clearedAt })
    }
  }
  client.$transaction = vi.fn(async (fn: any) => fn(client))
  return { prisma: client }
})

vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshCompletedDays: vi.fn()
}))

const copy = (id: string, source: string, duplicateOf: string | null = null) => ({
  id,
  userId: 'user-1',
  source,
  externalId: id,
  type: 'Ride',
  title: 'Ride',
  date: new Date('2026-03-28T12:00:00Z'),
  durationSec: 3600,
  isDuplicate: Boolean(duplicateOf),
  duplicateOf,
  plannedWorkoutId: null,
  autoLinkDisabledAt: null,
  separatedFromIds: [] as string[]
})

const separate = (id: string) => (unlinkDuplicateHandler as any)({ context: { params: { id } } })
const merge = (primaryWorkoutId: string, secondaryWorkoutId: string) =>
  (mergeHandler as any)({ body: { primaryWorkoutId, secondaryWorkoutId } })
const groups = (workouts = db.workouts) =>
  deduplicationService
    .findDuplicateGroups(workouts)
    .map((group) => group.workouts.map((w) => w.id).sort())
const row = (id: string) => db.workouts.find((w) => w.id === id)

describe('POST /api/workouts/[id]/unlink-duplicate', () => {
  const reconcile = vi.spyOn(pbDetectionService, 'reconcileWorkout')
  const detect = vi.spyOn(pbDetectionService, 'detectPBs')
  beforeEach(() => {
    vi.mocked(dispatchTask).mockClear()
    reconcile.mockReset().mockResolvedValue({ isRebuilt: true })
    detect.mockReset().mockResolvedValue([])
    db.workouts = [
      copy('garmin', 'garmin'),
      copy('strava', 'strava', 'garmin'),
      copy('whoop', 'whoop', 'garmin')
    ]
  })

  it('keeps deduplication from merging the separated activity again', async () => {
    await separate('strava')

    expect(row('strava')).toMatchObject({ isDuplicate: false, duplicateOf: null })
    expect(row('strava').separatedFromIds.sort()).toEqual(['garmin', 'whoop'])
    expect(groups()).toEqual([])
    expect(groups([...db.workouts].reverse())).toEqual([])
  })

  it('does not merge them through a copy that arrives later', async () => {
    await separate('strava')
    db.workouts.push(copy('wahoo', 'wahoo'))

    const together = () =>
      [...groups(), ...groups([...db.workouts].reverse())].filter(
        (ids) => ids.includes('strava') && ids.some((id) => ['garmin', 'whoop'].includes(id))
      )
    expect(together()).toEqual([])

    // Once merged, the new copy stands for the activity that strava was separated from.
    Object.assign(row('garmin'), { isDuplicate: true, duplicateOf: 'wahoo' })
    Object.assign(row('whoop'), { duplicateOf: 'wahoo' })
    expect([...groups(), ...groups([...db.workouts].reverse())].flat()).not.toContain('strava')
  })

  it.each([
    ['garmin', 'strava'],
    ['strava', 'garmin'],
    ['strava', 'whoop']
  ])('is lifted by merging %s and %s by hand', async (primary, secondary) => {
    await separate('strava')
    await merge(primary, secondary)

    expect(db.workouts.map((w) => w.separatedFromIds)).toEqual([[], [], []])
  })

  it('merging another activity by hand leaves the separation alone', async () => {
    db.workouts.push(copy('manual', 'manual'))
    await separate('strava')
    await merge('garmin', 'manual')

    expect(row('strava').separatedFromIds.sort()).toEqual(['garmin', 'whoop'])
  })

  it.each([
    [1800, 120],
    [3600, 235]
  ])(
    'restores the original effort for a recording now lasting %i seconds',
    async (durationSec, expected) => {
      db.workouts = [
        { ...copy('recording', 'intervals'), rpe: 4, sessionRpe: 235 },
        { ...copy('manual', 'manual'), rpe: 8, manuallyEditedFields: ['rpe'] }
      ]
      await merge('recording', 'manual')
      expect(row('recording')).toMatchObject({ rpe: 8, sessionRpe: 480 })

      Object.assign(row('recording'), { durationSec, sessionRpe: 8 * (durationSec / 60) })
      await separate('manual')

      expect(row('recording')).toMatchObject({ rpe: 4, durationSec, sessionRpe: expected })
    }
  )

  it('enqueues reconciliation of both activities in order once they are apart', async () => {
    reconcile.mockImplementation(async () => {
      expect(row('strava').isDuplicate).toBe(false)
      return { isRebuilt: true }
    })
    await separate('strava')

    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'rebuild-personal-bests',
      {
        userId: 'user-1',
        mode: 'reconcile',
        reconcileWorkoutId: 'garmin',
        detectWorkoutId: 'strava',
        clearedMarker: { backfilledAt, clearedAt }
      },
      { concurrencyKey: 'user-1', tags: ['user:user-1'] }
    )

    const [, payload] = vi.mocked(dispatchTask).mock.calls[0]!
    await pbDetectionService.reconcileWorkout(payload.userId, payload.reconcileWorkoutId)
    await pbDetectionService.detectPBs(payload.detectWorkoutId)

    expect(reconcile).toHaveBeenCalledExactlyOnceWith('user-1', 'garmin')
    expect(detect).toHaveBeenCalledExactlyOnceWith('strava')
    expect(reconcile.mock.invocationCallOrder[0]!).toBeLessThan(detect.mock.invocationCallOrder[0]!)
  })
})

describe('the plans of merged activities', () => {
  beforeEach(() => {
    vi.spyOn(pbDetectionService, 'reconcileWorkout').mockResolvedValue({ isRebuilt: true })
    vi.spyOn(pbDetectionService, 'detectPBs').mockResolvedValue([])
    db.plans = {}
    db.workouts = [
      { ...copy('garmin', 'garmin'), plannedWorkoutId: 'plan-visible' },
      { ...copy('strava', 'strava', 'garmin'), plannedWorkoutId: 'plan-hidden' },
      copy('manual', 'manual')
    ]
  })

  it.each([
    ['separation', () => separate('strava'), null],
    [
      'promotion',
      () => (promoteHandler as any)({ context: { params: { id: 'strava' } } }),
      'plan-visible'
    ],
    ['merge', () => merge('strava', 'garmin'), 'plan-visible']
  ] as const)(
    'leaves a plan skipped while its recording was hidden after %s',
    async (_name, run, expected) => {
      db.plans['plan-hidden'] = 'SKIPPED'
      const client = prisma as any
      client.planAdherence = { deleteMany: async () => ({ count: 0 }) }
      client.workout.updateManyAndReturn = async () => []

      await run()

      expect(row('strava')).toMatchObject({ isDuplicate: false, plannedWorkoutId: expected })
      expect(db.plans['plan-hidden']).toBe('SKIPPED')
    }
  )

  it('completes the own plan of a separated copy', async () => {
    await separate('strava')

    expect(db.plans).toEqual({ 'plan-hidden': 'COMPLETED' })
  })

  it.each([
    ['promoted', () => (promoteHandler as any)({ context: { params: { id: 'strava' } } })],
    ['merged as the primary', () => merge('strava', 'garmin')]
  ])('completes the own plan of a copy that is %s', async (_name, run) => {
    await run()

    expect(row('strava').isDuplicate).toBe(false)
    expect(db.plans).toEqual({ 'plan-hidden': 'COMPLETED', 'plan-visible': 'PENDING' })
  })

  it.each([
    ['separation', () => separate('strava')],
    ['promotion', () => (promoteHandler as any)({ context: { params: { id: 'strava' } } })],
    ['merge', () => merge('strava', 'garmin')]
  ])('a %s waits as long as a plan of the athlete can hold the lock', async (_name, run) => {
    vi.mocked(prisma.$transaction).mockClear()
    await run()
    expect(vi.mocked(prisma.$transaction).mock.calls[0]![1]).toEqual(USER_LOCK_TRANSACTION)
  })

  it('takes the plan of the visible activity when a hidden copy is merged', async () => {
    await merge('manual', 'strava')

    expect(row('manual').plannedWorkoutId).toBe('plan-visible')
    expect(db.plans['plan-visible']).toBe('COMPLETED')
  })
})

describe('separating what a merge moved', () => {
  beforeEach(() => {
    vi.spyOn(pbDetectionService, 'reconcileWorkout').mockResolvedValue({ isRebuilt: true })
    vi.spyOn(pbDetectionService, 'detectPBs').mockResolvedValue([])
    db.plans = {}
    db.workouts = [
      { ...copy('a', 'garmin'), tss: 40, trainingLoad: 40, manuallyEditedFields: [] },
      {
        ...copy('b', 'strava'),
        tss: 70,
        trainingLoad: 70,
        plannedWorkoutId: 'plan-1',
        manuallyEditedFields: ['tss', 'trainingLoad']
      }
    ]
    const client = prisma as any
    client.planAdherence = { deleteMany: async () => ({ count: 0 }) }
    client.workout.updateManyAndReturn = async () => []
  })

  it('gives back the load, its marks and the planned workout', async () => {
    await merge('a', 'b')
    expect(row('a')).toMatchObject({ tss: 70, plannedWorkoutId: 'plan-1' })

    await separate('b')

    expect(row('a')).toMatchObject({
      tss: 40,
      trainingLoad: 40,
      manuallyEditedFields: ['chosenCopy'],
      plannedWorkoutId: null,
      customMetrics: {}
    })
    expect(row('b')).toMatchObject({ tss: 70, plannedWorkoutId: 'plan-1' })
  })

  it('gives back a provider load and calculates the own one of the workout left', async () => {
    const load = { tss: 64, trainingLoad: 64 }
    const before = { tss: null, trainingLoad: null, marks: [] }
    Object.assign(row('a'), load, {
      customMetrics: { movedByMerge: { load: { from: 'b', measured: true, ...load, before } } }
    })
    Object.assign(row('b'), load, {
      manuallyEditedFields: [],
      isDuplicate: true,
      duplicateOf: 'a'
    })

    await separate('b')

    expect(row('a')).toMatchObject({ tss: null, trainingLoad: null })
    expect(calculateWorkoutStress).toHaveBeenCalledWith('a', expect.any(String))
  })

  it('leaves a planned workout open that goes back to a hidden copy', async () => {
    const movedByMerge = {
      plan: {
        from: 'b',
        planId: 'plan-1',
        manual: false,
        wasManual: false,
        autoLinkDisabledAt: null
      }
    }
    Object.assign(row('a'), {
      plannedWorkoutId: 'plan-1',
      isDuplicate: true,
      duplicateOf: 'c',
      customMetrics: { movedByMerge }
    })
    Object.assign(row('b'), { isDuplicate: true, duplicateOf: 'c' })
    db.workouts.push({ ...copy('c', 'whoop'), plannedWorkoutId: 'plan-2' })

    await separate('a')

    expect(row('a')).toMatchObject({ isDuplicate: false, plannedWorkoutId: null })
    expect(db.plans).toEqual({})
  })

  it('gives back a planned workout that a promotion moved', async () => {
    Object.assign(row('a'), { plannedWorkoutId: 'plan-1' })
    Object.assign(row('b'), { plannedWorkoutId: null, isDuplicate: true, duplicateOf: 'a' })
    await (promoteHandler as any)({ context: { params: { id: 'b' } } })
    expect(row('b')).toMatchObject({ isDuplicate: false, plannedWorkoutId: 'plan-1' })

    await separate('a')

    expect(row('a')).toMatchObject({ plannedWorkoutId: 'plan-1' })
    expect(row('b')).toMatchObject({ plannedWorkoutId: null })
  })

  it('leaves a load that was corrected again after the merge', async () => {
    await merge('a', 'b')
    Object.assign(row('a'), { tss: 90, trainingLoad: 90 })

    await separate('b')

    expect(row('a')).toMatchObject({
      tss: 90,
      manuallyEditedFields: ['tss', 'trainingLoad', 'chosenCopy']
    })
  })
})
