import { beforeEach, describe, expect, it, vi } from 'vitest'

import mergeHandler from '../../../../../server/api/workouts/merge.post'
import { refreshCompletedDays } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import promoteHandler from '../../../../../server/api/workouts/[id]/promote.post'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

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
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: {
    detectPBs: vi.fn(async () => []),
    removeUnsupported: vi.fn(async (_userId: string, id: string) =>
      id === 'c' ? [] : [`OF_${id}`]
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
    $queryRaw: async () => []
  }
  client.$transaction = async (fn: any) => fn(client)
  return { prisma: client }
})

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
    db.plans = ['p', 'q'].map((id) => ({ id, completed: true, completionStatus: 'COMPLETED' }))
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
      { userId: 'user-1', mode: 'rebuild', types: ['OF_a'] },
      expect.objectContaining({ concurrencyKey: 'user-1' })
    )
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
