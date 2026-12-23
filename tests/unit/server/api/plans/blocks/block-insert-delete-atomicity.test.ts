import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../../server/utils/db'
import { trainingBlockRepository } from '../../../../../../server/utils/repositories/trainingBlockRepository'
import { trainingPlanRepository } from '../../../../../../server/utils/repositories/trainingPlanRepository'

// The real shiftPlanDates runs here. The global client has no write methods, so a shift run
// outside the handler's transaction is recorded on its own and survives the rollback.
const { state, tx, globalClient } = vi.hoisted(() => {
  const state = { writes: [] as string[], committed: [] as string[], failOn: '' }
  const client = (log: (name: string) => void) => ({
    $queryRaw: async () => [],
    $executeRawUnsafe: async (sql: string) => log(sql.match(/UPDATE "(\w+)"/)![1]!),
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
    plannedWorkout: { deleteMany: async () => log('deleteWorkouts') }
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
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-a' }))
}))
vi.mock('../../../../../../server/utils/db', () => ({ prisma: { $transaction: vi.fn() } }))

const insert = async () => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/index.post')
  return (handler as any)({
    params: { id: 'plan-a' },
    body: { name: 'New', type: 'BASE', primaryFocus: 'AEROBIC', durationWeeks: 1, order: 1 }
  })
}

const remove = async () => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/[blockId].delete')
  return (handler as any)({ params: { id: 'plan-a', blockId: 'block-a' } })
}

beforeEach(() => {
  Object.assign(state, { writes: [], committed: [], failOn: '' })
  let open = false
  vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => {
    if (open) return fn(globalClient)
    open = true
    const result = await fn(tx)
    state.committed.push(...state.writes)
    return result
  })
  vi.spyOn(trainingPlanRepository, 'getById').mockResolvedValue({
    id: 'plan-a',
    startDate: new Date('2027-01-04'),
    blocks: [{ id: 'block-b', order: 1, durationWeeks: 1, weeks: [] }]
  } as any)
  vi.spyOn(trainingBlockRepository, 'getById').mockResolvedValue({
    id: 'block-a',
    trainingPlanId: 'plan-a',
    plan: { userId: 'user-a' },
    durationWeeks: 2,
    order: 1,
    weeks: [{ id: 'week-1' }]
  } as any)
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

  it.each(failures)('commits nothing when the %s write fails', async (failOn) => {
    state.failOn = failOn
    await expect(run()).rejects.toThrow(`${failOn} failed`)
    expect(state.committed).toEqual([])
  })
})
