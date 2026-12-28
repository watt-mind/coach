import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../../server/utils/db'
import {
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts,
  removeGeneratedPlannedWorkouts
} from '../../../../../../server/utils/planned-workout-service'
import { trainingBlockRepository } from '../../../../../../server/utils/repositories/trainingBlockRepository'
import { trainingWeekRepository } from '../../../../../../server/utils/repositories/trainingWeekRepository'

// The real shiftPlanDates runs here. The global client has no write methods, so any write
// outside the transaction throws.
const { state, tx } = vi.hoisted(() => {
  const state = { writes: [] as string[], committed: [] as string[], failOn: '' }
  const write = (name: string) => {
    if (state.failOn === name) throw new Error(`${name} failed`)
    state.writes.push(name)
  }
  const tx = {
    $queryRaw: async () => [],
    event: { findMany: async () => [] },
    $executeRaw: async (sql: TemplateStringsArray) =>
      write(sql.join().match(/UPDATE "(\w+)"/)![1]!),
    trainingBlock: { findMany: async () => [{ id: 'block-b' }], update: async () => write('meta') },
    trainingWeek: {
      findMany: async () => [{ id: 'week-3' }],
      deleteMany: async () => write('deleteWeeks')
    },
    plannedWorkout: {
      deleteMany: async () => write('deleteWorkouts'),
      findMany: async () => [{ id: 'workout-1', date: new Date('2999-01-01') }]
    }
  }
  return { state, tx }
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
  markMovedPlannedWorkouts: vi.fn(async () => ['workout-1']),
  queueMovedPlannedWorkouts: vi.fn(),
  processQueuedRemovals: vi.fn(),
  removeGeneratedPlannedWorkouts: vi.fn(async (client: any) => {
    await client.plannedWorkout.deleteMany()
    return 2
  })
}))

const resize = async () => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/[blockId].patch')
  return (handler as any)({
    params: { id: 'plan-a', blockId: 'block-a' },
    body: { durationWeeks: 1 }
  })
}

describe('PATCH block resize', () => {
  beforeEach(() => {
    Object.assign(state, { writes: [], committed: [], failOn: '' })
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => {
      state.writes = []
      const result = await fn(tx)
      state.committed.push(...state.writes)
      return result
    })
    vi.mocked(prisma.$transaction).mockClear()
    vi.spyOn(trainingBlockRepository, 'getById').mockResolvedValue({
      id: 'block-a',
      trainingPlanId: 'plan-a',
      plan: { userId: 'user-a' },
      durationWeeks: 2,
      order: 1,
      type: 'BASE',
      weeks: [
        { id: 'week-1', weekNumber: 1 },
        { id: 'week-2', weekNumber: 2 }
      ]
    } as any)
  })

  it('commits the resize and each date shift once, together', async () => {
    await resize()
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(state.committed).toEqual([
      'deleteWorkouts',
      'deleteWeeks',
      'TrainingBlock',
      'TrainingWeek',
      'PlannedWorkout',
      'meta'
    ])
  })

  it('marks the shifted workouts in the transaction and queues them after the commit', async () => {
    vi.mocked(queueMovedPlannedWorkouts).mockClear()
    vi.mocked(queueMovedPlannedWorkouts).mockImplementationOnce(async () => {
      expect(state.committed).toContain('meta')
    })
    await resize()
    expect(markMovedPlannedWorkouts).toHaveBeenCalledWith(tx, 'user-a', {
      id: { in: ['workout-1'] }
    })
    expect(queueMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith('user-a', ['workout-1'])
  })

  it('removes the generated workouts of the dropped week and starts their removals after the commit', async () => {
    vi.mocked(processQueuedRemovals).mockImplementationOnce(async () => {
      expect(state.committed).toContain('meta')
    })
    await resize()
    expect(removeGeneratedPlannedWorkouts).toHaveBeenLastCalledWith(
      tx,
      'user-a',
      ['week-2'],
      expect.any(Date)
    )
    expect(processQueuedRemovals).toHaveBeenLastCalledWith(2)
  })

  it.each(['TrainingWeek', 'PlannedWorkout', 'meta'])(
    'commits nothing when the %s write fails',
    async (failOn) => {
      state.failOn = failOn
      await expect(resize()).rejects.toThrow(`${failOn} failed`)
      expect(state.committed).toEqual([])
    }
  )

  it('adds weeks by the rhythm of the plan when the override is removed', async () => {
    const create = vi.spyOn(trainingWeekRepository, 'create').mockResolvedValue({} as any)
    vi.spyOn(trainingBlockRepository, 'getById').mockResolvedValue({
      id: 'block-a',
      trainingPlanId: 'plan-a',
      plan: { userId: 'user-a', recoveryRhythm: 4, blocks: [] },
      durationWeeks: 1,
      recoveryWeekIndex: 2,
      order: 1,
      type: 'BASE',
      weeks: [{ id: 'week-1', weekNumber: 1, isRecovery: false, endDate: new Date('2999-01-04') }]
    } as any)
    const { default: handler } =
      await import('../../../../../../server/api/plans/[id]/blocks/[blockId].patch')

    await (handler as any)({
      params: { id: 'plan-a', blockId: 'block-a' },
      body: { durationWeeks: 2, recoveryWeekIndex: null }
    })

    expect(create.mock.calls[0]![0]).toMatchObject({ weekNumber: 2, isRecovery: false })
  })
})
