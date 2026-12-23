import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../../server/utils/db'
import { shiftPlanDates } from '../../../../../../server/utils/plan-logic'
import { trainingBlockRepository } from '../../../../../../server/utils/repositories/trainingBlockRepository'

const { calls, tx } = vi.hoisted(() => {
  const calls: string[] = []
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray) => {
      calls.push(sql.join('?').includes('FOR UPDATE') ? 'lock' : 'query')
      return []
    },
    trainingBlock: {
      update: async () => calls.push('meta'),
      updateMany: async () => calls.push('reorder'),
      delete: async () => calls.push('deleteBlock')
    },
    trainingWeek: { create: async () => calls.push('createWeek') },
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
  plan: { userId: 'user-a' },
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
    expect(calls).toEqual(['lock', 'read', 'meta'])
    expect(shiftPlanDates).not.toHaveBeenCalled()
  })

  it('shifts by the locked duration when the block is deleted', async () => {
    blockChangesWhileWaiting(block(2), block(4))
    await remove()
    expect(calls.slice(0, 2)).toEqual(['lock', 'read'])
    expect(shiftPlanDates).toHaveBeenCalledExactlyOnceWith('plan-a', 1, -28, tx)
  })

  it.each([
    ['resize', () => resize(4)],
    ['delete', remove]
  ])('returns 404 when the block is gone before the %s gets the lock', async (_name, run) => {
    blockChangesWhileWaiting(block(2), null)
    await expect(run()).rejects.toMatchObject({ statusCode: 404 })
    expect(calls).toEqual(['lock', 'read'])
    expect(shiftPlanDates).not.toHaveBeenCalled()
  })
})
