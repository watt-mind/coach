import { expect, it, vi } from 'vitest'
import { NOT_COMPLETED } from '../../../../../../server/utils/plan-logic'
import { NOT_NOTE_WHERE } from '../../../../../../server/utils/planned-sessions'
import { plannedWorkoutRepository } from '../../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list: vi.fn(async () => []) }
}))
vi.stubGlobal('defineRouteMeta', () => {})

const getRange = async () => {
  const handler = (await import('../../../../../../server/api/workouts/planned/range.get'))
    .default as any
  return handler({ path: '/?start=2026-06-01&end=2026-06-07' })
}

it('offers neither completed nor skipped workouts nor notes', async () => {
  await getRange()

  expect(vi.mocked(plannedWorkoutRepository.list).mock.calls[0]![1]!.where).toEqual({
    AND: [NOT_COMPLETED, { completionStatus: { not: 'SKIPPED' } }, NOT_NOTE_WHERE]
  })
})

it('names Intervals.icu only for the sessions that have its event number', async () => {
  vi.mocked(plannedWorkoutRepository.list).mockResolvedValueOnce([
    { id: 'made-here', externalId: 'adhoc-0f8fad5b' },
    { id: 'on-intervals', externalId: '52000001' },
    { id: 'none', externalId: null }
  ] as any)

  const { workouts } = await getRange()

  expect(workouts.map((workout: any) => workout.source)).toEqual(['manual', 'intervals', 'manual'])
})
