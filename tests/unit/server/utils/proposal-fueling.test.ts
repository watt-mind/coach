import { afterEach, expect, it, vi } from 'vitest'
import { answerPlanProposal } from '../../../../server/utils/plan-proposals'
import { refreshStoredFuelingPlans } from '../../../../server/utils/nutrition/refresh-stored-fueling'
const changes = vi.hoisted(() =>
  [10, 11, 12].map((day) => ({
    action: 'SKIP',
    workoutId: String(day),
    type: 'Ride',
    date: '2099-12-' + day
  }))
)
vi.mock('../../../../server/utils/db', () => {
  const prisma: any = {
    $queryRaw: vi.fn(),
    $transaction: (run: any) => run(prisma),
    event: { findMany: async () => [] },
    integration: { findMany: async () => [] },
    workout: { findMany: async () => [] },
    wellness: { findMany: async () => [] },
    calendarNote: {
      findMany: async () => [
        { category: 'SICK', startDate: new Date('2099-12-09'), endDate: new Date('2099-12-13') }
      ]
    },
    athleteJourneyEvent: { findMany: async () => [] },
    trainingAvailability: { findMany: async () => [] },
    plannedWorkout: {
      findMany: async ({ where }: any) =>
        where.id?.in.length === 0
          ? []
          : changes.map((c) => ({
              id: c.workoutId,
              date: new Date(c.date),
              type: 'Ride',
              durationSec: 3600,
              completedWorkouts: [],
              trainingWeek: {
                endDate: new Date('2099-12-13'),
                block: { plan: { status: 'ACTIVE' } }
              }
            })),
      updateMany: async () => ({ count: 1 })
    },
    planProposal: {
      findFirst: async () => ({
        kind: 'UNWELL',
        status: 'OPEN',
        createdAt: new Date('2099-12-09T07:00Z'),
        changes
      }),
      updateMany: async () => ({ count: 1 }),
      update: vi.fn()
    }
  }
  return { prisma }
})
vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))
afterEach(() => vi.useRealTimers())
it('refreshes overlapping loading days together', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2099-12-09T09:00Z') })
  await answerPlanProposal('u', 'UTC', 'p', 'accept')
  expect(refreshStoredFuelingPlans).toHaveBeenCalledTimes(1)
  expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
    'u',
    changes.map((c) => new Date(c.date)),
    'PlanProposal'
  )
})
