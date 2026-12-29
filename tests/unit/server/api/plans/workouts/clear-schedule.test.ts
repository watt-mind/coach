import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOT_COMPLETED } from '../../../../../../server/utils/plan-logic'

const mocks = vi.hoisted(() => ({
  timezone: 'UTC',
  findMany: vi.fn(),
  findWeeks: vi.fn(),
  findByTarget: vi.fn(),
  deleteMany: vi.fn(),
  findIntegration: vi.fn(),
  fetchRemote: vi.fn(),
  deleteRemote: vi.fn(),
  queueRemoval: vi.fn(),
  refresh: vi.fn(),
  dispatch: vi.fn(),
  queueMany: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))

vi.mock('../../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: mocks.refresh
}))
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: mocks.dispatch
}))
vi.mock('../../../../../../server/utils/db', () => {
  const prisma = {
    $queryRaw: async () => [],
    $transaction: async (run: any) => run(prisma),
    syncQueue: { createMany: mocks.queueMany },
    user: { findUnique: vi.fn(async () => ({ timezone: mocks.timezone })) },
    trainingWeek: { findMany: mocks.findWeeks },
    trainingPlan: { findFirst: vi.fn(async () => null) },
    event: { findMany: async () => [{ externalId: '900' }] },
    integration: { findUnique: mocks.findIntegration, findFirst: mocks.findIntegration },
    plannedWorkout: {
      findMany: mocks.findMany,
      findUnique: vi.fn(async () => null),
      findFirst: mocks.findByTarget,
      deleteMany: mocks.deleteMany
    }
  }
  return { prisma }
})
vi.mock('../../../../../../server/utils/intervals', () => ({
  isIntervalsEventId: (id: unknown) => typeof id === 'string' && /^\d+$/.test(id),
  deleteIntervalsPlannedWorkout: mocks.deleteRemote,
  fetchIntervalsPlannedWorkouts: mocks.fetchRemote
}))
vi.mock('../../../../../../server/utils/intervals-sync', () => ({
  queuePlannedWorkoutRemoval: mocks.queueRemoval
}))

const past = async () =>
  (await import('../../../../../../server/api/plans/workouts/past.delete')).default
const future = async () =>
  (await import('../../../../../../server/api/plans/workouts/future.delete')).default
const orphaned = async () =>
  (await import('../../../../../../server/api/plans/workouts/orphaned.delete')).default

/** The races that ending a plan leaves on the calendar. */
const isNoRace = expect.objectContaining({ externalId: { notIn: ['900'] } })

describe('clear schedule endpoints', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    mocks.findMany
      .mockReset()
      .mockResolvedValue([
        { id: 'w1', externalId: null, managedBy: 'COACH_WATTS', completedWorkouts: [] }
      ])
    mocks.deleteMany.mockReset().mockResolvedValue({ count: 1 })
    mocks.findIntegration.mockReset().mockResolvedValue(null)
    mocks.fetchRemote.mockReset().mockResolvedValue([])
    mocks.findWeeks.mockReset().mockResolvedValue([])
    mocks.findByTarget.mockReset().mockResolvedValue(null)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps today when clearing the past in a western evening', async () => {
    mocks.timezone = 'America/Los_Angeles'
    vi.setSystemTime(new Date('2026-06-11T03:00:00Z')) // 10 June, 20:00 local

    const result: any = await (await past())({} as any)

    expect(mocks.findMany.mock.calls[0]![0].where.date).toEqual({
      lt: new Date('2026-06-10T00:00:00Z')
    })
    expect(result.count).toBe(1)
  })

  it('keeps today when clearing the future in an eastern morning', async () => {
    mocks.timezone = 'Australia/Sydney'
    vi.setSystemTime(new Date('2026-06-10T21:00:00Z')) // 11 June, 07:00 local
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })

    const result: any = await (await future())({} as any)

    const today = new Date('2026-06-11T00:00:00Z')
    expect(mocks.findMany.mock.calls[0]![0].where.date).toEqual({ gt: today })
    expect(mocks.deleteMany.mock.calls[0]![0].where.date).toEqual({ gt: today })
    expect(mocks.fetchRemote.mock.calls[0]![1]).toEqual(new Date('2026-06-12T00:00:00Z'))
    expect(result.count).toBe(1)
  })

  it.each([
    ['past', past, 'w1'],
    ['future', future, 'w1'],
    ['orphaned', orphaned, '123']
  ])('queues a failed removal from Intervals.icu when clearing %s workouts', async (...args) => {
    const [name, handler, workoutId] = args
    const error = new Error('Intervals API error: 503')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.queueRemoval.mockReset()
    mocks.deleteRemote.mockReset().mockRejectedValue(error)
    // The removal does not depend on the setting for planned workouts.
    mocks.findIntegration.mockResolvedValue({
      id: 'int-1',
      settings: { importPlannedWorkouts: false }
    })
    mocks.findMany.mockResolvedValue([
      { id: 'w1', externalId: '123', managedBy: 'COACH_WATTS', completedWorkouts: [] }
    ])
    if (name === 'orphaned') {
      mocks.fetchRemote.mockResolvedValue([
        { id: 123, description: '[CoachWatts]', start_date_local: '2020-01-01T00:00:00' }
      ])
    }

    const result: any = await (await handler())({} as any)

    expect(result.pendingCount).toBe(1)
    expect(mocks.queueRemoval).toHaveBeenCalledExactlyOnceWith('user-1', workoutId, '123', error)
  })

  it.each([
    ['past', past],
    ['future', future]
  ])('removes the published event when clearing %s workouts', async (_name, handler) => {
    mocks.deleteRemote.mockReset().mockResolvedValue(undefined)
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    const workout = (id: string, externalId: string, eventId?: string) => ({
      id,
      externalId,
      managedBy: 'COACH_WATTS',
      completedWorkouts: [],
      publishTargets: eventId ? [{ externalId: eventId, createdByCoachWatts: true }] : []
    })
    mocks.findMany.mockResolvedValue([
      workout('w1', 'ai_gen_1', '111'),
      workout('w2', '222', '333'),
      workout('w3', 'ai_gen_3')
    ])

    await (
      await handler()
    )({} as any)

    expect(mocks.findMany.mock.calls[0]![0].include.publishTargets).toBeDefined()
    expect(mocks.deleteRemote.mock.calls.map((call) => call[1])).toEqual(['111', '333'])
  })

  it('keeps an event of the active plan that only the publish target knows', async () => {
    mocks.deleteRemote.mockReset().mockResolvedValue(undefined)
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany.mockResolvedValue([])
    mocks.findWeeks.mockResolvedValue([{ id: 'week-1' }])
    mocks.findByTarget.mockImplementation(async ({ where }: any) =>
      where.publishTargets.some.externalId === '111'
        ? { id: 'w1', trainingWeekId: 'week-1', date: new Date('2020-01-02T00:00:00Z') }
        : null
    )
    mocks.fetchRemote.mockResolvedValue(
      [111, 222].map((id) => ({
        id,
        description: '[CoachWatts]',
        start_date_local: '2020-01-02T00:00:00'
      }))
    )

    await (
      await orphaned()
    )({} as any)

    expect(mocks.deleteRemote.mock.calls.map((call) => call[1])).toEqual(['222'])
  })

  const published = (id: string, externalId: string, extra: object = {}) => ({
    id,
    externalId,
    managedBy: 'COACH_WATTS',
    date: new Date('2020-01-02T00:00:00Z'),
    publishTargets: [],
    completedWorkouts: [],
    ...extra
  })

  it('leaves a completed workout dated after today, with its event', async () => {
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany.mockResolvedValueOnce([
      published('done', '222', { completedWorkouts: [{ id: 'activity-1' }] }),
      published('own', '333', { managedBy: 'USER', completed: true }),
      published('open', '111')
    ])
    mocks.fetchRemote.mockResolvedValue(
      [222, 333].map((id) => ({ id, description: '[CoachWatts]' }))
    )

    await (
      await future()
    )({} as any)

    expect(mocks.deleteRemote.mock.calls.map((call) => call[1])).toEqual(['111'])
    expect(mocks.deleteMany.mock.calls.map((call) => call[0].where.id)).toEqual([
      { notIn: ['done', 'own'] }
    ])
  })

  it.each([
    ['past', past],
    ['future', future]
  ])('keeps a %s workout whose removal cannot be queued', async (name, handler) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.deleteRemote.mockReset().mockRejectedValue(new Error('Intervals API error: 503'))
    mocks.queueRemoval.mockReset().mockRejectedValue(new Error('database busy'))
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany.mockResolvedValueOnce([published('w1', '123')]).mockResolvedValue([])
    mocks.findByTarget.mockResolvedValue(null)
    mocks.fetchRemote.mockResolvedValue([
      { id: 123, description: '[CoachWatts]', start_date_local: '2020-01-02T00:00:00' }
    ])

    const result: any = await (await handler())({} as any)

    expect(result.pendingCount).toBe(0)
    const wheres = mocks.deleteMany.mock.calls.map((call) => call[0].where)
    if (name === 'future') {
      expect(wheres[0].id).toEqual({ notIn: ['w1'] })
      // The remote cleanup leaves the local row alone.
      expect(wheres).toHaveLength(1)
    } else {
      expect(wheres.map((where) => where.id)).toEqual([{ in: [] }])
      expect(wheres[0]).toMatchObject({ managedBy: 'COACH_WATTS', completed: false })
    }
  })

  it('deletes local orphans together with the queued removals of their events', async () => {
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.queueMany.mockReset()
    mocks.deleteMany.mockResolvedValue({ count: 2 })
    const orphans = [published('old', '111'), published('local', 'ai_gen_1')]
    mocks.findMany
      .mockResolvedValueOnce(orphans) // local orphans
      .mockResolvedValueOnce([]) // future ones without a week
      .mockResolvedValueOnce(orphans) // candidates of the removal
      .mockResolvedValue([]) // survivors

    const result: any = await (await orphaned())({} as any)

    expect(mocks.queueMany.mock.calls[0]![0].data).toEqual([
      expect.objectContaining({ operation: 'DELETE', payload: { externalId: '111' } })
    ])
    // A workout edited, completed or activated during the remote scan no longer matches.
    expect(mocks.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: 'user-1',
        id: { in: ['old', 'local'] },
        managedBy: 'COACH_WATTS',
        OR: [
          { trainingWeekId: null, date: { not: expect.any(Date) } },
          { trainingWeek: { block: { plan: { isTemplate: false, status: { not: 'ACTIVE' } } } } }
        ],
        AND: [NOT_COMPLETED, isNoRace],
        NOT: { structureGenerationRuns: expect.any(Object) }
      }
    })
    expect(result).toMatchObject({ localCount: 2, pendingCount: 1 })
    expect(mocks.dispatch).toHaveBeenCalledWith('process-sync-queue', {})
  })

  it("keeps today's recommendation when the day turns during the scan of orphans", async () => {
    vi.setSystemTime(new Date('2026-03-10T23:59:00Z'))
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany.mockResolvedValue([])
    mocks.fetchRemote.mockImplementation(async () => {
      vi.setSystemTime(new Date('2026-03-11T00:01:00Z'))
      return []
    })

    await (
      await orphaned()
    )({} as any)

    const { where } = mocks.findMany.mock.calls.at(-1)![0]
    expect(where.OR[0]).toEqual({
      trainingWeekId: null,
      date: { not: new Date('2026-03-11T00:00:00Z') }
    })
  })

  it("keeps the athlete's own and completed workouts that the scan of orphans finds", async () => {
    mocks.deleteRemote.mockReset().mockResolvedValue(undefined)
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany.mockResolvedValue([])
    const rows: Record<string, object> = {
      '111': published('own', '111', { managedBy: 'USER' }),
      '222': published('done', '222', { completed: true }),
      '333': published('old', '333')
    }
    mocks.findByTarget.mockImplementation(
      async ({ where }: any) => rows[where.publishTargets.some.externalId]
    )
    mocks.fetchRemote.mockResolvedValue(
      Object.keys(rows).map((id) => ({
        id,
        description: '[CoachWatts]',
        start_date_local: '2020-01-02T00:00:00'
      }))
    )

    await (
      await orphaned()
    )({} as any)

    expect(mocks.deleteRemote).not.toHaveBeenCalled()
    expect(mocks.findMany.mock.calls.at(-1)![0].where.id).toEqual({ in: ['old'] })
  })

  it("keeps the athlete's own workouts when clearing the future", async () => {
    mocks.deleteRemote.mockReset().mockResolvedValue(undefined)
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany.mockResolvedValue([published('own', '111', { managedBy: 'USER' })])
    mocks.fetchRemote.mockResolvedValue(
      [111, 222].map((id) => ({ id, description: '[CoachWatts]' }))
    )

    await (
      await future()
    )({} as any)

    expect(mocks.deleteRemote.mock.calls.map((call) => call[1])).toEqual([222])
    expect(mocks.deleteMany.mock.calls.map((call) => call[0].where)).toEqual([
      expect.objectContaining({ managedBy: 'COACH_WATTS', ...NOT_COMPLETED })
    ])
  })

  it('leaves a workout moved to today whose event still has the old date', async () => {
    mocks.deleteRemote.mockReset().mockResolvedValue(undefined)
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })
    mocks.findMany
      .mockResolvedValueOnce([]) // after today
      .mockResolvedValueOnce([
        published('moved', '111'),
        published('target', 'ai_gen_1', { publishTargets: [{ externalId: '222' }] })
      ])
    mocks.fetchRemote.mockResolvedValue(
      [111, 222, 333].map((id) => ({ id, description: '[CoachWatts]' }))
    )

    await (
      await future()
    )({} as any)

    expect(mocks.deleteRemote.mock.calls.map((call) => call[1])).toEqual([333])
    // Only the one for workouts after today.
    expect(mocks.deleteMany).toHaveBeenCalledTimes(1)
  })

  it('never selects the workouts of saved plan templates', async () => {
    const notTemplate = { block: { plan: { isTemplate: false } } }

    await (
      await past()
    )({} as any)
    expect(mocks.findMany.mock.calls[0]![0].where.OR).toEqual([
      { trainingWeekId: null },
      { trainingWeek: notTemplate }
    ])

    mocks.findMany.mockClear()
    await (
      await orphaned()
    )({} as any)
    const planOrphans = mocks.findMany.mock.calls[0]![0].where.OR[1]
    expect(planOrphans.trainingWeek).toEqual(notTemplate)
  })

  it('keeps the races that an ended plan left behind (CW-1479)', async () => {
    mocks.findMany.mockClear()
    await (
      await orphaned()
    )({} as any)
    const orphanReads = mocks.findMany.mock.calls.slice(0, 2).map(([query]) => query.where.AND)
    expect(orphanReads).toEqual(Array(2).fill([NOT_COMPLETED, isNoRace]))
  })

  it("uses the athlete's local day for orphans without a plan", async () => {
    mocks.timezone = 'America/Los_Angeles'
    vi.setSystemTime(new Date('2026-06-11T03:00:00Z')) // 10 June, 20:00 local

    await (
      await orphaned()
    )({} as any)

    const today = new Date('2026-06-10T00:00:00Z')
    expect(mocks.findMany.mock.calls[0]![0].where.OR[0].date).toEqual({ lt: today })
    expect(mocks.findMany.mock.calls[1]![0].where.date).toEqual({ gt: today })
  })

  it.each([
    ['future', future],
    ['orphaned', orphaned]
  ])('refreshes the fueling plans after clearing %s workouts', async (_name, handler) => {
    const date = new Date('2026-07-01T00:00:00Z')
    mocks.refresh.mockReset()
    mocks.findMany.mockResolvedValue([
      { id: 'w1', externalId: null, managedBy: 'COACH_WATTS', date, completedWorkouts: [] }
    ])

    await (
      await handler()
    )({} as any)

    expect(mocks.refresh).toHaveBeenCalledWith(
      'user-1',
      expect.arrayContaining([date]),
      expect.any(String)
    )
  })
})
