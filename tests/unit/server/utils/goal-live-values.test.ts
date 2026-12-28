import { expect, it, vi } from 'vitest'
import { loadGoalWeek } from '../../../../server/utils/goal-live-values'

const { getForUser } = vi.hoisted(() => ({ getForUser: vi.fn() }))
vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser }
}))

const goal = { type: 'CONSISTENCY', metric: 'Workouts', status: 'ACTIVE' }

it("adds up the workouts of the athlete's own week", async () => {
  getForUser.mockResolvedValue([
    { durationSec: 5400, tss: 80 },
    { durationSec: 1800, tss: null, trainingLoad: 20 },
    // Counted, but its load is no TSS
    { durationSec: 3600, tss: null, trimp: 60 }
  ])
  // Still Sunday in Los Angeles
  const week = await loadGoalWeek(
    'u',
    [goal],
    'America/Los_Angeles',
    new Date('2026-12-28T05:00:00Z')
  )

  expect(week).toEqual({ hours: 3, workouts: 3, tss: 100 })
  expect(getForUser).toHaveBeenCalledWith(
    'u',
    expect.objectContaining({
      startDate: new Date('2026-12-21T08:00:00.000Z'),
      endDate: new Date('2026-12-28T07:59:59.999Z')
    })
  )
})

it('asks for no workouts when no active goal counts them', async () => {
  getForUser.mockClear()
  const goals = [
    { ...goal, status: 'COMPLETED' },
    { type: 'PERFORMANCE', metric: 'FTP' }
  ]
  expect(await loadGoalWeek('u', goals, 'UTC')).toBeUndefined()
  expect(getForUser).not.toHaveBeenCalled()
})
