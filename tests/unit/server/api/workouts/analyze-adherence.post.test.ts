import { beforeEach, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/workouts/[id]/analyze-adherence.post'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('getRouterParam', () => 'w1')
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { findFirst: vi.fn(), dispatch: vi.fn(async () => ({ id: 'run-1' })) }
})
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'u1' } })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findFirst: mocks.findFirst, findMany: vi.fn(async () => []) } }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

beforeEach(() => {
  mocks.dispatch.mockClear()
})

it.each([
  ['a comparison is running', 'p1', 'PROCESSING', 1, 0],
  ['the last one succeeded', 'p1', 'COMPLETED', 1, 1],
  ['the running one died', 'p1', 'PROCESSING', 20, 1],
  ['the running one is of an earlier plan', 'p0', 'PROCESSING', 1, 1]
])('when %s', async (_name, plannedWorkoutId, analysisStatus, minutesAgo, starts) => {
  mocks.findFirst.mockResolvedValue({
    id: 'w1',
    plannedWorkoutId: 'p1',
    planAdherence: {
      plannedWorkoutId,
      analysisStatus,
      updatedAt: new Date(Date.now() - minutesAgo * 60_000)
    }
  })

  await expect((handler as any)({})).resolves.toMatchObject({ success: true })
  expect(mocks.dispatch).toHaveBeenCalledTimes(starts)
})

it('compares no single leg with the plan of the whole race', async () => {
  mocks.findFirst.mockResolvedValue({
    id: 'w1',
    type: 'Swim',
    plannedWorkoutId: 'p1',
    plannedWorkout: { id: 'p1', type: 'Triathlon', title: 'Race', structuredWorkout: null },
    planAdherence: null
  })

  await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 400 })
  expect(mocks.dispatch).not.toHaveBeenCalled()
})
