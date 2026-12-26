import { afterEach, expect, it, vi } from 'vitest'
import {
  getCurrentPlanProposal,
  preparePlanProposal
} from '../../../../server/utils/plan-proposals'
const db = vi.hoisted(() => ({
  plannedWorkout: { findMany: vi.fn() },
  workout: { findMany: vi.fn() },
  wellness: { findMany: async () => [] },
  event: { findMany: async () => [] },
  athleteJourneyEvent: { findMany: async () => [] },
  calendarNote: { findMany: vi.fn() },
  trainingAvailability: { findMany: vi.fn() },
  planProposal: {
    findMany: async () => [],
    updateMany: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn()
  },
  $transaction: vi.fn()
}))
vi.mock('../../../../server/utils/db', () => ({ prisma: db }))
afterEach(() => vi.useRealTimers())
it('honors future holidays when proposing and accepting a move', async () => {
  const now = new Date('2026-12-22T09:15Z')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const workout = {
    id: 'p',
    title: 'Ride',
    date: new Date('2026-12-21'),
    durationSec: 3600,
    tss: 100,
    type: 'Ride',
    completed: false,
    completedWorkouts: [],
    trainingWeek: { endDate: new Date('2026-12-27'), block: { plan: { status: 'ACTIVE' } } }
  }
  db.plannedWorkout.findMany.mockResolvedValue([workout])
  db.workout.findMany.mockResolvedValue([{ date: new Date('2026-12-19'), tss: 10 }])
  db.trainingAvailability.findMany.mockResolvedValue([{ dayOfWeek: 4, morning: true }])
  db.planProposal.findFirst.mockResolvedValue({
    status: 'OPEN',
    kind: 'MISSED',
    changes: [{ action: 'MOVE', date: '2026-12-21', to: '2026-12-24', workoutId: 'p' }]
  })
  const startDate = new Date('2026-12-24')
  db.calendarNote.findMany.mockResolvedValue([])
  expect(await getCurrentPlanProposal('u', 'UTC')).not.toBeNull()
  db.calendarNote.findMany.mockImplementation(({ where }) =>
    where.startDate.lte >= startDate
      ? [{ category: 'HOLIDAY', startDate, endDate: new Date('2026-12-27') }]
      : []
  )
  expect.soft(await getCurrentPlanProposal('u', 'UTC')).toBeNull()
  expect((await preparePlanProposal('u', 'UTC', now)).created).toBeNull()
})
