import { afterEach, expect, it, vi } from 'vitest'
import { answerPlanProposal, getCurrentPlanProposal } from '../../../../server/utils/plan-proposals'

const db = vi.hoisted(() => ({
  planProposal: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  plannedWorkout: { findMany: vi.fn() },
  workout: { findMany: vi.fn() },
  integration: { findMany: async () => [] },
  calendarNote: { findMany: vi.fn(async (): Promise<object[]> => []) },
  event: { findMany: vi.fn(async () => []) },
  wellness: { findMany: vi.fn(async () => []) },
  athleteJourneyEvent: { findMany: vi.fn(async (): Promise<object[]> => []) },
  $transaction: vi.fn()
}))
vi.mock('../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: { getFullSchedule: async () => [] }
}))
vi.mock('../../../../server/utils/planned-workout-service', () => ({
  updatePlannedWorkoutForUser: vi.fn()
}))
vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({}))
vi.mock('../../../../server/utils/structure-generation-run', () => ({}))

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

const day = (offset: number) => new Date(Date.UTC(2026, 5, 10 + offset))

function session(offset: number) {
  return {
    id: String(offset),
    date: day(offset),
    title: 'Tempo',
    type: 'Run',
    durationSec: 3600,
    startTime: null,
    tss: 100,
    completed: false,
    completedWorkouts: [],
    trainingWeek: { endDate: day(4), block: { plan: { status: 'ACTIVE', isTemplate: false } } }
  }
}

it('does not shorten a run already recorded when the rest of the week still needs easing', async () => {
  vi.useFakeTimers().setSystemTime(day(0))
  const changes = [0, 2].map((offset) => ({
    action: 'SHORTEN',
    workoutId: String(offset),
    title: 'Tempo',
    type: 'Run',
    date: day(offset).toISOString().slice(0, 10),
    fromSec: 3600,
    toSec: 2100,
    fromTss: 100,
    toTss: 58
  }))
  db.planProposal.findFirst.mockResolvedValue({
    id: 'old',
    userId: 'u',
    status: 'OPEN',
    kind: 'LOW_WEEK',
    changes
  })
  db.plannedWorkout.findMany.mockImplementation(({ where }) =>
    [-3, -2, -1, 0, 2].map(session).filter((s) => !where.id || where.id.in.includes(s.id))
  )
  db.workout.findMany.mockResolvedValue([
    { date: day(-12), tss: 100 },
    { date: day(0), type: 'Run', tss: 60 }
  ])
  db.$transaction.mockImplementation((run) => run(db))
  db.planProposal.updateMany.mockResolvedValue({ count: 1 })

  await expect(answerPlanProposal('u', 'UTC', 'old', 'accept')).rejects.toMatchObject({
    statusCode: 409
  })
  expect(db.planProposal.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      changes: [expect.objectContaining({ workoutId: '2' })]
    })
  })
})

it('can offer today before a holiday that starts tomorrow', async () => {
  vi.useFakeTimers().setSystemTime(day(0))
  db.calendarNote.findMany.mockResolvedValue([
    { category: 'HOLIDAY', startDate: day(1), endDate: day(4) }
  ])
  db.plannedWorkout.findMany.mockResolvedValue([session(-1)])
  db.workout.findMany.mockResolvedValue([{ date: day(-5), tss: 40 }])
  db.planProposal.findFirst.mockResolvedValue({
    status: 'OPEN',
    kind: 'MISSED',
    changes: [
      {
        action: 'MOVE',
        workoutId: '-1',
        title: 'Tempo',
        type: 'Run',
        date: '2026-06-09',
        to: '2026-06-10'
      }
    ]
  })
  expect(await getCurrentPlanProposal('u', 'UTC')).toMatchObject({
    kind: 'MISSED',
    changes: [{ to: '2026-06-10' }]
  })
})

it('keeps this morning’s ride out of the previous seven and 28 days of training', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-06-10T07:00:00Z'))
  db.plannedWorkout.findMany.mockImplementation(({ where }) =>
    // The ride of this morning can be the run of yesterday, so three others were missed.
    [-4, -3, -2, -1, 2].map(session).filter((s) => !where.id || where.id.in.includes(s.id))
  )
  db.workout.findMany.mockResolvedValue([
    { date: day(-12), tss: 100 },
    { date: new Date('2026-06-09T22:30:00Z'), type: 'Ride', tss: 220 }
  ])
  db.planProposal.findFirst.mockResolvedValue({
    status: 'OPEN',
    kind: 'LOW_WEEK',
    changes: [
      {
        action: 'SHORTEN',
        workoutId: '2',
        title: 'Tempo',
        type: 'Run',
        date: '2026-06-12',
        fromSec: 3600,
        toSec: 2100,
        fromTss: 100
      }
    ]
  })

  expect(await getCurrentPlanProposal('u', 'Asia/Tokyo')).toMatchObject({
    kind: 'LOW_WEEK',
    changes: [expect.objectContaining({ workoutId: '2', toSec: 2100 })]
  })
})

it('withdraws a catch-up after an injury but keeps it after ordinary muscle soreness', async () => {
  vi.useFakeTimers().setSystemTime(day(0))
  db.plannedWorkout.findMany.mockResolvedValue([session(-1)])
  db.workout.findMany.mockResolvedValue([{ date: day(-5), tss: 40 }])
  db.planProposal.findFirst.mockResolvedValue({
    status: 'OPEN',
    kind: 'MISSED',
    changes: [
      {
        action: 'MOVE',
        workoutId: '-1',
        title: 'Tempo',
        type: 'Run',
        date: '2026-06-09',
        to: '2026-06-10'
      }
    ]
  })
  const logged = { timestamp: day(-1), category: 'MUSCLE_PAIN', severity: 5 }
  db.athleteJourneyEvent.findMany.mockResolvedValue([{ ...logged, eventType: 'SYMPTOM' }])
  expect(await getCurrentPlanProposal('u', 'UTC')).toMatchObject({ kind: 'MISSED' })
  db.athleteJourneyEvent.findMany.mockResolvedValue([{ ...logged, eventType: 'WELLNESS_CHECK' }])
  expect(await getCurrentPlanProposal('u', 'UTC')).toBeNull()
})

it('offers a missed session anew when its start time has passed', async () => {
  vi.useFakeTimers().setSystemTime(day(0))
  db.plannedWorkout.findMany.mockResolvedValue([session(-1)])
  db.workout.findMany.mockResolvedValue([{ date: day(-5), tss: 40 }])
  const move = {
    action: 'MOVE',
    workoutId: '-1',
    title: 'Tempo',
    type: 'Run',
    date: '2026-06-09',
    to: '2026-06-10'
  }
  const offered = (id: string, changes: unknown[]) => ({
    id,
    userId: 'u',
    status: 'OPEN',
    kind: 'MISSED',
    changes
  })
  db.planProposal.findFirst
    .mockResolvedValueOnce(offered('old', [{ ...move, fromTime: null, startTime: '07:00' }]))
    .mockResolvedValueOnce(offered('new', [move]))
  expect(await getCurrentPlanProposal('u', 'UTC')).toMatchObject({ id: 'new', kind: 'MISSED' })
  expect(db.$transaction).toHaveBeenCalledTimes(1)
})

it('still offers the evening run when only the easy morning run was recorded', async () => {
  vi.useFakeTimers().setSystemTime(day(0))
  const morning = { ...session(-1), id: 'easy', completed: true, durationSec: 1800, tss: 25 }
  db.plannedWorkout.findMany.mockResolvedValue([morning, session(-1)])
  const recorded = (durationSec: number, tss: number) =>
    db.workout.findMany.mockResolvedValue([
      { date: day(-1), type: 'Run', durationSec, tss },
      { date: day(-5), type: 'Ride', tss: 40 }
    ])
  db.planProposal.findFirst.mockResolvedValue({
    status: 'OPEN',
    kind: 'MISSED',
    changes: [
      {
        action: 'MOVE',
        workoutId: '-1',
        title: 'Tempo',
        type: 'Run',
        date: '2026-06-09',
        to: '2026-06-10'
      }
    ]
  })
  recorded(1750, 24)
  expect(await getCurrentPlanProposal('u', 'UTC')).toMatchObject({ kind: 'MISSED' })
  // This one is the evening run
  recorded(3650, 104)
  expect(await getCurrentPlanProposal('u', 'UTC')).toBeNull()
})
