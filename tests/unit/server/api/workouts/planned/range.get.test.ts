import { expect, it, vi } from 'vitest'
import { plannedWorkoutRepository } from '../../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list: vi.fn(async () => []) }
}))

it('offers neither completed nor skipped workouts', async () => {
  const handler = (await import('../../../../../../server/api/workouts/planned/range.get'))
    .default as any

  await handler({ path: '/?start=2026-06-01&end=2026-06-07' })

  expect(vi.mocked(plannedWorkoutRepository.list).mock.calls[0]![1]!.where).toEqual({
    completed: false,
    completionStatus: { not: 'SKIPPED' }
  })
})
