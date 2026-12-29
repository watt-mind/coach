import { beforeEach, expect, it, vi } from 'vitest'

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  plannedWorkout: { findFirst: vi.fn(), update: vi.fn() }
}))
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('getRouterParam', () => 'w1')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: { $transaction: async (run: any) => run(tx) }
}))
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))

const unlink = async () => {
  const { default: handler } =
    await import('../../../../../../server/api/workouts/planned/[id]/unlink.post')
  return (handler as any)({})
}

beforeEach(() => vi.clearAllMocks())

it('makes a generated workout the athlete’s own, so that recalculating the week keeps it', async () => {
  tx.plannedWorkout.findFirst.mockResolvedValue({
    id: 'w1',
    managedBy: 'COACH_WATTS',
    externalId: '123'
  })
  await expect(unlink()).resolves.toEqual({ success: true })
  expect(tx.plannedWorkout.update.mock.lastCall![0].data).toMatchObject({
    trainingWeek: { disconnect: true },
    managedBy: 'USER',
    publishTargets: expect.anything()
  })
})

it('does not find the workout of somebody else', async () => {
  tx.plannedWorkout.findFirst.mockResolvedValue(null)
  await expect(unlink()).rejects.toMatchObject({ statusCode: 404 })
  expect(tx.plannedWorkout.update).not.toHaveBeenCalled()
})
