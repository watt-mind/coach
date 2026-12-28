import { beforeEach, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/workouts/deduplicate.post'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

vi.hoisted(() => {
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
})
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  defineEventHandler: (fn: any) => fn
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1', email: 'user@example.test' } })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'run' }))
}))

const post = (body: object) => (handler as any)({ body })
beforeEach(() => void vi.mocked(dispatchTask).mockClear())

it('hands the reviewed members to the worker, one run per selection (CW-1441)', async () => {
  const reviewedGroups = [{ bestWorkoutId: 'a', workoutIds: ['a', 'b'] }]
  await post({ dryRun: false, reviewedGroups })
  await post({ dryRun: false, reviewedGroups: [{ bestWorkoutId: 'a', workoutIds: ['a', 'c'] }] })

  const calls = vi.mocked(dispatchTask).mock.calls
  expect(calls[0]![1]).toMatchObject({ userId: 'user-1', reviewedGroups })
  expect(calls[0]![2]!.idempotencyKey).not.toBe(calls[1]![2]!.idempotencyKey)
})

it('refuses a selection it cannot read instead of merging everything', async () => {
  await expect(post({ reviewedGroups: ['a'] })).rejects.toMatchObject({ statusCode: 400 })
  expect(dispatchTask).not.toHaveBeenCalled()
})
