import { beforeEach, describe, expect, it, vi } from 'vitest'

import mergeHandler from '../../../../../server/api/workouts/merge.post'
import { refreshCompletedDays } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import promoteHandler from '../../../../../server/api/workouts/[id]/promote.post'
import { prisma } from '../../../../../server/utils/db'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { publishActivityEvent } from '../../../../../server/utils/activity-realtime'
import { linkWorkoutToPlannedWorkout } from '../../../../../server/utils/planned-workout-linking'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

const marker = vi.hoisted(() => ({ backfilledAt: '2026-01-01', clearedAt: '2026-03-01' }))
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('recalculateStressAfterDate', async () => {})
  return { workouts: [] as any[], records: [] as any[], plans: [] as any[] }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: {
    detectPBs: vi.fn(async () => []),
    clearBackfillMarker: vi.fn(),
    removeUnsupported: vi.fn(async (_userId: string, id: string) =>
      id === 'c' ? { types: [] } : { types: [`OF_${id}`], clearedMarker: marker }
    )
  }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({}))
}))
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((clause: any) => matches(row, clause))
      if (value?.in) return value.in.includes(row[key])
      if (value?.notIn) return !value.notIn.includes(row[key])
      if (value && 'not' in Object(value)) return (row[key] ?? null) !== value.not
      return row[key] === value
    })
  const table = (rows: () => any[]) => ({
    findFirst: async ({ where }: any) => rows().find((row) => matches(row, where)) ?? null,
    count: async ({ where }: any) => rows().filter((row) => matches(row, where)).length,
    findMany: async ({ where }: any) =>
      rows()
        .filter((row) => matches(row, where))
        .map((row) => ({ ...row })),
    update: async ({ where, data }: any) => {
      const { separatedFromIds: _, ...rest } = data
      Object.assign(
        rows().find((row) => row.id === where.id),
        rest
      )
    },
    updateMany: async ({ where, data }: any) =>
      rows()
        .filter((row) => matches(row, where))
        .forEach((row) => Object.assign(row, data))
  })
  const client: any = {
    workout: table(() => db.workouts),
    personalBest: table(() => db.records),
    plannedWorkout: table(() => db.plans),
    planAdherence: { deleteMany: vi.fn() },
    $queryRaw: async () => []
  }
  client.$transaction = async (fn: any) => fn(client)
  return { prisma: client }
})

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { markAnalysisOutdated: vi.fn() }
}))

vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshCompletedDays: vi.fn()
}))

const copy = (id: string, duplicateOf: string | null = null) => ({
  id,
  userId: 'user-1',
  date: new Date('2026-03-28T12:00:00Z'),
  isDuplicate: Boolean(duplicateOf),
  duplicateOf,
  plannedWorkoutId: null,
  autoLinkDisabledAt: null,
  separatedFromIds: []
})
const merge = (primaryWorkoutId: string, secondaryWorkoutId: string) =>
  (mergeHandler as any)({ body: { primaryWorkoutId, secondaryWorkoutId } })
const promote = (id: string) => (promoteHandler as any)({ context: { params: { id } } })
const queued = () => vi.mocked(dispatchTask).mock.lastCall?.[1].types
const links = () => Object.fromEntries(db.workouts.map((w) => [w.id, w.duplicateOf]))

describe('manual duplicate groups', () => {
  beforeEach(() => {
    db.workouts = [copy('a'), copy('b'), copy('c')]
    db.plans = ['p', 'q'].map((id) => ({
      id,
      userId: 'user-1',
      completed: true,
      completionStatus: 'COMPLETED'
    }))
    db.records = [{ userId: 'user-1', workoutId: 'b' }]
  })

  it('leaves one visible workout after two merges and a promotion', async () => {
    await merge('b', 'c')
    await merge('a', 'b')
    expect(links()).toEqual({ a: null, b: 'a', c: 'a' })

    await promote('c')

    expect(links()).toEqual({ a: 'c', b: 'c', c: null })
    expect(db.workouts.filter((w) => !w.isDuplicate).map((w) => w.id)).toEqual(['c'])
  })

  it('moves the records to the visible workout', async () => {
    await merge('a', 'b')
    expect(db.records[0].workoutId).toBe('a')
    expect(queued()).toEqual(['OF_a'])

    await promote('b')
    expect(db.records[0].workoutId).toBe('b')
    expect(queued()).toEqual(['OF_b'])
  })

  it('leaves the search through all workouts to the worker, and only when it is needed', async () => {
    vi.mocked(dispatchTask).mockClear()
    await merge('c', 'b')
    expect(dispatchTask).not.toHaveBeenCalled()

    await merge('a', 'c')
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'rebuild-personal-bests',
      { userId: 'user-1', mode: 'rebuild', types: ['OF_a'], clearedMarker: marker },
      expect.objectContaining({ concurrencyKey: 'user-1' })
    )
  })

  const corrected = { tss: 0, trainingLoad: 0, manuallyEditedFields: ['tss', 'trainingLoad'] }
  it.each([
    ['takes over a corrected load', { tss: 80 }, corrected, 0],
    ['keeps its own corrected load', { ...corrected, tss: 70 }, corrected, 70],
    ['does not take over another load', { tss: 80 }, { tss: 60 }, 80],
    [
      'does not take over the corrected load of a part',
      { tss: 80, durationSec: 7200, distanceMeters: 60_000 },
      { ...corrected, durationSec: 3600, distanceMeters: 30_000 },
      80
    ]
  ])('%s', async (_name, primary, secondary, expected) => {
    db.workouts = [
      { ...copy('a'), ...primary },
      { ...copy('b'), ...secondary }
    ]
    await merge('a', 'b')
    expect(db.workouts[0].tss).toBe(expected)
    if (expected !== 0) return
    expect(db.workouts[0]).toMatchObject({
      ...corrected,
      manuallyEditedFields: [...corrected.manuallyEditedFields, 'chosenCopy']
    })
  })

  it('keeps the choice of the plan that comes with a corrected load', async () => {
    db.workouts = [
      { ...copy('a'), tss: 80, manuallyEditedFields: [] },
      {
        ...copy('b'),
        ...corrected,
        plannedWorkoutId: 'p',
        manuallyEditedFields: ['tss', 'trainingLoad', 'plannedWorkoutId']
      }
    ]
    await merge('a', 'b')
    expect(db.workouts[0]).toMatchObject({ tss: 0, plannedWorkoutId: 'p' })
    expect(db.workouts[0].manuallyEditedFields.sort()).toEqual([
      'chosenCopy',
      'plannedWorkoutId',
      'trainingLoad',
      'tss'
    ])
  })

  it.each(['merge', 'promotion'])('has the moved records checked after a %s', async (kind) => {
    db.workouts = [copy('a'), copy('b', kind === 'merge' ? null : 'a')]
    vi.mocked(pbDetectionService.clearBackfillMarker).mockResolvedValueOnce(marker as any)
    vi.mocked(pbDetectionService.removeUnsupported).mockClear()
    if (kind === 'merge') await merge('a', 'b')
    else await promote('b')
    const id = kind === 'merge' ? 'a' : 'b'
    expect(pbDetectionService.removeUnsupported).toHaveBeenCalledWith('user-1', id, marker)

    db.workouts = [copy('a'), copy('b', kind === 'merge' ? null : 'a')]
    vi.mocked(pbDetectionService.clearBackfillMarker).mockResolvedValueOnce(marker as any)
    vi.mocked(pbDetectionService.detectPBs).mockRejectedValueOnce(new Error('timeout'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    if (kind === 'merge') await merge('a', 'b')
    else await promote('b')
    log.mockRestore()
    expect(pbDetectionService.removeUnsupported).toHaveBeenLastCalledWith('user-1', id, undefined)
  })

  it('does not take over the corrected load of a copy that was hidden before', async () => {
    db.workouts = [{ ...copy('a'), tss: 80 }, { ...copy('b', 'c'), ...corrected }, copy('c')]
    await merge('a', 'b')
    expect(db.workouts[0].tss).toBe(80)
  })

  it.each([
    ['another load', 80, 1],
    ['the same load', 0, 0]
  ])('replaces the results only after a correction to %s', async (_name, tss, count) => {
    db.workouts = [
      { ...copy('a'), tss, trainingLoad: null },
      { ...copy('b'), ...corrected }
    ]
    vi.mocked(prisma.planAdherence.deleteMany).mockClear()
    vi.mocked(workoutRepository.markAnalysisOutdated).mockClear()
    await merge('a', 'b')
    expect(prisma.planAdherence.deleteMany).toHaveBeenCalledTimes(count)
    expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledTimes(count)
  })

  it('refreshes the fueling of every day in the group', async () => {
    const dates = ['a', 'b', 'c'].map((_, i) => new Date(`2026-03-2${i + 6}T12:00:00Z`))
    db.workouts = [copy('a'), copy('b'), copy('c', 'b')].map((w, i) => ({ ...w, date: dates[i] }))

    await merge('a', 'b')
    expect(refreshCompletedDays).toHaveBeenLastCalledWith('user-1', dates, 'WorkoutMerge')

    await promote('b')
    expect(refreshCompletedDays).toHaveBeenLastCalledWith('user-1', dates, 'WorkoutPromote')
  })

  const completedPlans = () => db.plans.filter((plan) => plan.completed).map(({ id }) => id)

  it('plans the workout again that only the hidden copy had completed', async () => {
    db.workouts[0].plannedWorkoutId = 'p'
    db.workouts[1].plannedWorkoutId = 'q'

    await merge('a', 'b')
    expect(completedPlans()).toEqual(['p'])
    expect(db.plans[1].completionStatus).toBe('PENDING')
  })

  it('does so when a copy with its own plan is promoted', async () => {
    db.workouts = [
      { ...copy('a'), plannedWorkoutId: 'p' },
      { ...copy('b', 'a'), plannedWorkoutId: 'q' }
    ]

    await promote('b')
    expect(completedPlans()).toEqual(['q'])
  })

  it('keeps the plan the athlete chose after the merge when a copy is promoted (CW-1441)', async () => {
    db.plans.forEach((plan) => Object.assign(plan, { completed: false }))
    db.workouts[1].plannedWorkoutId = 'p'
    await merge('a', 'b')

    await linkWorkoutToPlannedWorkout(prisma as any, { ...db.workouts[0] }, 'q')
    await promote('b')

    expect(db.workouts[1]).toMatchObject({ isDuplicate: false, plannedWorkoutId: 'q' })
    expect(completedPlans()).toEqual(['q'])
    expect(publishActivityEvent).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ entityId: 'b' })
    )
  })

  it('takes the choice of the plan over with the plan', async () => {
    db.workouts = [
      { ...copy('a'), plannedWorkoutId: 'p', manuallyEditedFields: ['title', 'plannedWorkoutId'] },
      { ...copy('b', 'a'), manuallyEditedFields: ['type'] }
    ]
    await promote('b')
    expect(db.workouts[1]).toMatchObject({
      plannedWorkoutId: 'p',
      manuallyEditedFields: ['type', 'plannedWorkoutId', 'chosenCopy']
    })
  })

  it('does not bring back the plan of a promoted copy after an unlink (CW-1441)', async () => {
    db.plans.forEach((plan) => Object.assign(plan, { completed: false }))
    db.workouts = [
      copy('a'),
      { ...copy('b', 'a'), plannedWorkoutId: 'p', autoLinkDisabledAt: new Date() }
    ]
    await promote('b')
    expect(db.workouts[1].plannedWorkoutId).toBeNull()
    expect(completedPlans()).toEqual([])
  })

  it('keeps a plan that both copies, or the visible one behind them, had completed', async () => {
    db.workouts[0].plannedWorkoutId = db.workouts[1].plannedWorkoutId = 'p'
    await merge('a', 'b')
    expect(completedPlans()).toContain('p')

    db.workouts = [copy('a'), copy('b', 'c'), { ...copy('c'), plannedWorkoutId: 'q' }]
    await merge('a', 'b')
    expect(db.workouts[0].plannedWorkoutId).toBe('q')
    expect(completedPlans()).toContain('q')
  })

  it('repairs a chain of links on promotion', async () => {
    db.workouts = [copy('a'), copy('b', 'a'), copy('c', 'b')]

    await promote('c')

    expect(links()).toEqual({ a: 'c', b: 'c', c: null })
  })
})
