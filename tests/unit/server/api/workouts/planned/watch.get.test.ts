import { expect, it, vi } from 'vitest'
import { NOT_COMPLETED } from '../../../../../../server/utils/plan-logic'
import { plannedWorkoutRepository } from '../../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(async () => ({ ftp: 200 })) } }
}))
vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => null) }
}))
vi.mock('../../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    list: vi.fn(async () => [
      { id: 'run', date: new Date('2026-06-01'), title: 'Run', type: 'Run', durationSec: 1800 },
      { id: 'rest', date: new Date('2026-06-02'), title: 'Rest', type: 'Rest' }
    ])
  }
}))

vi.stubGlobal('defineRouteMeta', vi.fn())

const get = async (query: string) => {
  const handler = (await import('../../../../../../server/api/workouts/planned/watch.get'))
    .default as any
  return handler({ path: `/?${query}` })
}

it('lists the workouts that are still to do, without rest days', async () => {
  const { workouts } = await get('start=2026-06-01&end=2026-06-08')

  expect(workouts.map((workout: any) => workout.id)).toEqual(['run'])
  const [userId, options] = vi.mocked(plannedWorkoutRepository.list).mock.calls[0]!
  expect(userId).toBe('user-1')
  expect(options!.where).toEqual({
    AND: [NOT_COMPLETED, { completionStatus: { not: 'SKIPPED' } }]
  })
})

it.each([
  'start=2026-06-01',
  'start=2026-06-08&end=2026-06-01',
  'start=2026-06-01&end=2026-07-01',
  'start=2026-99-01&end=2026-06-01'
])('refuses %s', async (query) => {
  await expect(get(query)).rejects.toMatchObject({ statusCode: 400 })
})
