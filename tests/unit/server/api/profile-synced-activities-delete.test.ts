import { expect, it, vi } from 'vitest'

const { tx, reset } = vi.hoisted(() => ({
  tx: { workout: { findMany: vi.fn(), deleteMany: vi.fn() } },
  reset: vi.fn()
}))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user' } })
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    personalBest: { deleteMany: async () => ({ count: 0 }) },
    fitFile: { deleteMany: async () => ({ count: 0 }) },
    user: { update: vi.fn() },
    $transaction: async (run: any) => run(tx)
  }
}))
vi.mock('../../../../server/utils/planned-workout-linking', () => ({
  resetPlanWithoutActivities: reset
}))

it('resets the linked planned workouts after wiping the activities', async () => {
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  tx.workout.findMany.mockResolvedValue([{ plannedWorkoutId: 'p1' }, { plannedWorkoutId: 'p2' }])
  tx.workout.deleteMany.mockResolvedValue({ count: 3 })
  const { default: handler } =
    await import('../../../../server/api/profile/synced-activities.delete')

  await expect((handler as any)({})).resolves.toMatchObject({ counts: { workouts: 3 } })

  expect(reset.mock.calls).toEqual([
    [tx, 'p1'],
    [tx, 'p2']
  ])
  expect(tx.workout.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
    reset.mock.invocationCallOrder[0]!
  )
})
