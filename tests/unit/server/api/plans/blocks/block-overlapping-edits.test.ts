import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../../server/utils/db'
import { shiftPlanDates } from '../../../../../../server/utils/plan-logic'
import { trainingBlockRepository } from '../../../../../../server/utils/repositories/trainingBlockRepository'

const { calls, tx } = vi.hoisted(() => {
  const calls: string[] = []
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray) => {
      const text = sql.join('?')
      calls.push(text.includes('"User"') ? 'user' : text.includes('FOR UPDATE') ? 'lock' : 'query')
      return []
    },
    trainingPlan: { findFirst: vi.fn(async (): Promise<any> => null), update: vi.fn() },
    trainingBlock: {
      update: async () => calls.push('meta'),
      updateMany: async () => calls.push('reorder'),
      delete: async () => calls.push('deleteBlock')
    },
    trainingWeek: {
      create: vi.fn(async (_args: any) => calls.push('createWeek')),
      findMany: vi.fn()
    },
    plannedWorkout: { deleteMany: async () => calls.push('deleteWorkouts') }
  }
  return { calls, tx }
})

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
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
  removeGeneratedPlannedWorkouts: vi.fn(async () => 0)
}))
vi.mock('../../../../../../server/utils/plan-logic', async (original) => ({
  ...(await original<typeof import('../../../../../../server/utils/plan-logic')>()),
  shiftPlanDates: vi.fn()
}))

const params = { id: 'plan-a', blockId: 'block-a' }
const resize = async (durationWeeks: number) => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/[blockId].patch')
  return (handler as any)({ params, body: { durationWeeks } })
}
const remove = async () => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/[blockId].delete')
  return (handler as any)({ params })
}

const block = (durationWeeks: number) => ({
  id: 'block-a',
  trainingPlanId: 'plan-a',
  plan: { userId: 'user-a', status: 'ACTIVE', blocks: [] as any[] },
  startDate: new Date('2027-01-04'),
  durationWeeks,
  order: 1,
  type: 'BASE',
  weeks: Array.from({ length: durationWeeks }, (_, i) => ({
    id: `week-${i + 1}`,
    weekNumber: i + 1,
    endDate: new Date('2027-01-10')
  }))
})

// The block as first read, then as another request left it by the time the lock is granted.
function blockChangesWhileWaiting(before: any, after: any) {
  vi.spyOn(trainingBlockRepository, 'getById').mockImplementation((async (
    _id: string,
    _options: any,
    client?: any
  ) => {
    if (client !== tx) return before
    calls.push('read')
    return after
  }) as any)
}

describe('overlapping block edits', () => {
  beforeEach(() => {
    calls.length = 0
    vi.mocked(shiftPlanDates).mockClear()
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(tx))
  })

  it('does not repeat a resize that another request already made', async () => {
    blockChangesWhileWaiting(block(2), block(4))
    await resize(4)
    expect(calls).toEqual(['user', 'lock', 'read', 'meta'])
    expect(shiftPlanDates).not.toHaveBeenCalled()
  })

  it('starts the weeks of an extended block on the ramp of recent training', async () => {
    const plan = block(1)
    blockChangesWhileWaiting(plan, plan)
    tx.trainingWeek.findMany.mockResolvedValue([
      { isRecovery: false, startDate: new Date('2027-01-04'), endDate: new Date('2027-01-10') }
    ])
    vi.useFakeTimers({ now: new Date('2027-01-04T12:00:00Z'), toFake: ['Date'] })

    await resize(2)

    vi.useRealTimers()
    // 240 minutes in the first loading week, 10% more in the second
    expect(tx.trainingWeek.create.mock.calls[0]![0].data.volumeTargetMinutes).toBe(264)
  })

  it('counts the recovery week of an extended block from the stored ones', async () => {
    const stored = (id: string, order: number, recovery: number, count: number) => ({
      ...block(count),
      order,
      weeks: block(count).weeks.map((w) => ({ ...w, isRecovery: w.weekNumber === recovery }))
    })
    const extended = stored('block-a', 2, 4, 4)
    extended.plan.blocks = [stored('base', 1, 0, 3), extended, stored('peak', 3, 0, 1)] as any
    blockChangesWhileWaiting(extended, extended)
    tx.trainingWeek.findMany.mockResolvedValue([])
    tx.trainingWeek.create.mockClear()

    await resize(8)

    const created = tx.trainingWeek.create.mock.calls.map(([{ data }]) => data.isRecovery)
    // Week 8 of the plan follows a recovery week
    expect(created).toEqual([false, false, false, true])
  })

  it('shifts by the locked duration when the block is deleted', async () => {
    blockChangesWhileWaiting(block(2), block(4))
    await remove()
    expect(calls.slice(0, 3)).toEqual(['user', 'lock', 'read'])
    expect(shiftPlanDates).toHaveBeenCalledExactlyOnceWith(
      'plan-a',
      1,
      -28,
      expect.any(Date),
      tx,
      []
    )
  })

  it.each([
    ['resize', () => resize(4)],
    ['delete', remove]
  ])('returns 404 when the block is gone before the %s gets the lock', async (_name, run) => {
    blockChangesWhileWaiting(block(2), null)
    await expect(run()).rejects.toMatchObject({ statusCode: 404 })
    expect(calls).toEqual(['user', 'lock', 'read'])
    expect(shiftPlanDates).not.toHaveBeenCalled()
  })
})

// A database stand-in whose plan lock is held until the transaction ends.
function planDatabase() {
  const createWeek = vi.fn(async (_args: any) => ({}))
  const blocks = [
    { id: 'block-a', order: 1, durationWeeks: 1, startDate: new Date('2027-01-04'), weeks: [] }
  ] as any[]
  let held = Promise.resolve()

  vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => {
    let release = () => {}
    try {
      return await fn({
        $queryRaw: async (sql: TemplateStringsArray) => {
          if (!sql.join('?').includes('FOR UPDATE')) return []
          const previous = held
          held = new Promise<void>((resolve) => (release = resolve))
          await previous
          return []
        },
        trainingPlan: {
          findFirst: async () => ({
            id: 'plan-a',
            status: 'ACTIVE',
            blocks: blocks.map((b) => ({ ...b }))
          })
        },
        trainingBlock: {
          updateMany: async ({ where }: any) => {
            for (const b of blocks) if (b.order >= where.order.gte) b.order++
          },
          create: async ({ data }: any) => {
            const created = { id: `block-${blocks.length + 1}`, ...data, weeks: [] }
            blocks.push(created)
            return created
          }
        },
        trainingWeek: { create: createWeek }
      })
    } finally {
      release()
    }
  })
  return { blocks, createWeek }
}

const insert = async (order?: number) => {
  const { default: handler } =
    await import('../../../../../../server/api/plans/[id]/blocks/index.post')
  return (handler as any)({
    params: { id: 'plan-a' },
    body: { name: 'New', type: 'BASE', primaryFocus: 'AEROBIC', durationWeeks: 1, order }
  })
}

describe('block inserts', () => {
  // The plan starts on 4 January 2027; a later block of a plan that is over starts at today's week.
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-04T12:00:00Z'), toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([true, false])('looks at the week after a new block (recovery: %s)', async (follows) => {
    const { blocks, createWeek } = planDatabase()
    const weeks = (...recovery: boolean[]) =>
      recovery.map((isRecovery, i) => ({
        isRecovery,
        weekNumber: i + 1,
        startDate: new Date('2027-01-04'),
        endDate: new Date('2027-01-10')
      }))
    Object.assign(blocks[0], { type: 'BASE', durationWeeks: 3, weeks: weeks(false, false, false) })
    blocks.push({
      ...blocks[0],
      id: 'block-b',
      order: 2,
      durationWeeks: 1,
      weeks: weeks(follows),
      startDate: new Date('2027-01-25')
    })

    await insert(2)
    expect(createWeek.mock.calls[0]![0].data.isRecovery).toBe(!follows)
  })

  it('gives overlapping inserts consecutive orders and start dates', async () => {
    const { blocks } = planDatabase()

    await Promise.all([insert(), insert()])

    expect(blocks.map((b) => [b.order, b.startDate.toISOString().slice(0, 10)])).toEqual([
      [1, '2027-01-04'],
      [2, '2027-01-11'],
      [3, '2027-01-18']
    ])
  })

  it('starts a new block on the ramp of recent training', async () => {
    const { createWeek } = planDatabase()

    await insert()

    expect(createWeek.mock.calls[0]![0].data.volumeTargetMinutes).toBe(240)
  })

  it.each([0, -1, 3])('returns 400 for order %i in a one-block plan', async (order) => {
    const { blocks } = planDatabase()

    await expect(insert(order)).rejects.toMatchObject({ statusCode: 400 })
    expect(blocks).toHaveLength(1)
  })
})
