import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../../server/utils/db'
import {
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts,
  removeGeneratedPlannedWorkouts
} from '../../../../../../server/utils/planned-workout-service'
import { trainingBlockRepository } from '../../../../../../server/utils/repositories/trainingBlockRepository'

// The real shiftPlanDates runs here. The global client has no write methods, so a shift run
// outside the handler's transaction is recorded on its own and survives the rollback.
const { state, tx, globalClient } = vi.hoisted(() => {
  const state = { writes: [] as string[], committed: [] as string[], failOn: '' }
  const client = (log: (name: string) => void) => ({
    $queryRaw: async () => [],
    event: { findMany: async () => [] },
    trainingPlan: {
      findFirst: async () => ({
        id: 'plan-a',
        startDate: new Date('2027-01-04'),
        status: 'ACTIVE',
        blocks: [
          {
            id: '655760e4-10e2-48b2-b09e-511812132084',
            order: 1,
            durationWeeks: 1,
            startDate: new Date('2027-01-04'),
            weeks: []
          }
        ]
      }),
      update: async () => ({})
    },
    $executeRaw: async (sql: TemplateStringsArray) => log(sql.join().match(/UPDATE "(\w+)"/)![1]!),
    trainingBlock: {
      findMany: async () => [{ id: 'block-b' }],
      updateMany: async () => log('reorder'),
      create: async () => (log('createBlock'), { id: 'block-new' }),
      delete: async () => log('deleteBlock')
    },
    trainingWeek: {
      findMany: async () => [{ id: 'week-3' }],
      create: async () => log('createWeek')
    },
    plannedWorkout: {
      deleteMany: async () => log('deleteWorkouts'),
      findMany: async () => [{ id: 'workout-1', date: new Date('2999-01-01') }]
    }
  })
  const write = (name: string) => {
    if (state.failOn === name) throw new Error(`${name} failed`)
    state.writes.push(name)
  }
  const tx = client(write)
  // A second transaction opened on the global client commits independently.
  const globalClient = client((name) => state.committed.push(name))
  return { state, tx, globalClient }
})

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../../../server/utils/plans/moved-sessions', () => ({
  findOtherDays: vi.fn(async () => new Map())
}))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-a' }))
}))
vi.mock('../../../../../../server/utils/db', () => ({ prisma: { $transaction: vi.fn() } }))
vi.mock('../../../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../../server/utils/plans/replaced-plans', () => ({
  clearDaysTakenOver: vi.fn(async () => 0)
}))
vi.mock('../../../../../../server/utils/plans/recent-volume', () => ({
  getRampBaseMinutes: vi.fn(async () => 240)
}))
vi.mock('../../../../../../server/utils/planned-workout-service', () => ({
  endGeneratedWeeks: vi.fn(),
  markMovedPlannedWorkouts: vi.fn(async () => ['workout-1']),
  queueMovedPlannedWorkouts: vi.fn(),
  processQueuedRemovals: vi.fn(),
  removeGeneratedPlannedWorkouts: vi.fn(async (client: any) => {
    await client.plannedWorkout.deleteMany()
    return 2
  })
}))

const insert = async (id?: string, order = 1) => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/index.post')
  return (handler as any)({
    params: { id: 'plan-a' },
    body: {
      creationId: id,
      name: 'New',
      type: 'BASE',
      primaryFocus: 'AEROBIC',
      durationWeeks: 1,
      order
    }
  })
}

const remove = async () => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/[blockId].delete')
  return (handler as any)({ params: { id: 'plan-a', blockId: 'block-a' } })
}

beforeEach(() => {
  vi.mocked(markMovedPlannedWorkouts).mockClear()
  vi.mocked(queueMovedPlannedWorkouts).mockClear()
  Object.assign(state, { writes: [], committed: [], failOn: '' })
  let open = false
  vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => {
    if (open) return fn(globalClient)
    open = true
    const result = await fn(tx)
    state.committed.push(...state.writes)
    return result
  })
  vi.spyOn(trainingBlockRepository, 'getById').mockResolvedValue({
    id: 'block-a',
    trainingPlanId: 'plan-a',
    plan: { userId: 'user-a', status: 'ACTIVE' },
    startDate: new Date('2027-01-04'),
    durationWeeks: 2,
    order: 1,
    weeks: [{ id: 'week-1' }]
  } as any)
})

it('returns a retried block without shifting the calendar twice', async () => {
  const id = '655760e4-10e2-48b2-b09e-511812132084'
  expect(await insert(id)).toMatchObject({ id })
  expect(state.writes).toEqual([])
})

describe.each([
  {
    name: 'POST block insert',
    run: insert,
    writes: [
      'reorder',
      'TrainingBlock',
      'TrainingWeek',
      'PlannedWorkout',
      'createBlock',
      'createWeek'
    ],
    failures: ['createBlock', 'createWeek']
  },
  {
    name: 'DELETE block',
    run: remove,
    writes: [
      'deleteWorkouts',
      'TrainingBlock',
      'TrainingWeek',
      'PlannedWorkout',
      'reorder',
      'deleteBlock'
    ],
    failures: ['reorder', 'deleteBlock']
  }
])('$name', ({ run, writes, failures }) => {
  it('commits each write and date shift once, together', async () => {
    await run()
    expect(state.committed).toEqual(writes)
  })

  it('marks the shifted workouts in the transaction and queues them after the commit', async () => {
    vi.mocked(queueMovedPlannedWorkouts).mockImplementationOnce(async () => {
      expect(state.committed).toEqual(writes)
    })
    await run()
    expect(markMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith(tx, 'user-a', {
      id: { in: ['workout-1'] }
    })
    expect(queueMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith('user-a', ['workout-1'])
  })

  it.each(failures)('commits nothing when the %s write fails', async (failOn) => {
    state.failOn = failOn
    await expect(run()).rejects.toThrow(`${failOn} failed`)
    expect(state.committed).toEqual([])
    expect(queueMovedPlannedWorkouts).not.toHaveBeenCalled()
  })
})

it('removes the generated workouts of a deleted block and starts their removals after the commit', async () => {
  vi.mocked(processQueuedRemovals).mockImplementationOnce(async () => {
    expect(state.committed).toContain('deleteBlock')
  })
  await remove()
  expect(removeGeneratedPlannedWorkouts).toHaveBeenLastCalledWith(
    tx,
    'user-a',
    ['week-1'],
    expect.any(Date)
  )
  expect(processQueuedRemovals).toHaveBeenLastCalledWith(2)
})

it('adds no block in the past behind weeks that are all over (CW-1630)', async () => {
  vi.useFakeTimers({ now: new Date('2027-02-03T12:00:00Z'), toFake: ['Date'] })
  const create = vi.spyOn(trainingBlockRepository, 'create')
  await insert(undefined, 2)
  expect(create.mock.lastCall![0]).toMatchObject({ startDate: new Date('2027-02-08') })
  vi.useRealTimers()
})
