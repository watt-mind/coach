import { expect, it, vi } from 'vitest'
import { answerPlanProposal } from '../../../../server/utils/plan-proposals'
import { refreshStoredFuelingPlans } from '../../../../server/utils/nutrition/refresh-stored-fueling'
const changes = vi.hoisted(() =>
  [10, 11, 12].map((day) => ({ action: 'SKIP', workoutId: String(day), date: '2099-12-' + day }))
)
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    event: { findMany: async () => [] },
    plannedWorkout: {
      findMany: async ({ where }: any) =>
        where.id.in.length
          ? changes.map((c) => ({ id: c.workoutId, date: new Date(c.date), completedWorkouts: [] }))
          : [],
      updateMany: async () => ({ count: 1 })
    },
    planProposal: {
      findFirst: async () => ({ kind: 'UNWELL', status: 'OPEN', changes }),
      updateMany: async () => ({ count: 1 }),
      update: vi.fn()
    }
  }
}))
vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))
it('refreshes overlapping loading days together', async () => {
  await answerPlanProposal('u', 'UTC', 'p', 'accept')
  expect(refreshStoredFuelingPlans).toHaveBeenCalledTimes(1)
  expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
    'u',
    changes.map((c) => new Date(c.date)),
    'PlanProposal'
  )
})
