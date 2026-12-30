import { H3Error } from 'h3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { answerPlanProposal } from '../../../../server/utils/plan-proposals'
const db = vi.hoisted(() => ({
  planAdherence: { deleteMany: vi.fn() },
  plannedWorkout: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  planProposal: {
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    update: vi.fn(),
    create: vi.fn()
  },
  integration: { findFirst: async () => null, findMany: async () => [] },
  event: { findMany: async () => [] },
  workout: { findMany: async () => [] },
  wellness: { findMany: async () => [{ date: new Date('2099-12-23'), tags: 'Sick' }] },
  calendarNote: { findMany: async () => [] },
  athleteJourneyEvent: { findMany: async () => [] },
  trainingAvailability: { findMany: async () => [] },
  $queryRaw: vi.fn(),
  $transaction: vi.fn()
}))
vi.mock('../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../server/utils/structure-generation-run', () => ({
  findActiveStructureGenerationRun: async () => null,
  supersedeActiveStructureGenerationRuns: vi.fn()
}))
vi.mock('../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => false
}))
vi.mock('../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
const date = '2099-12-26'
const original = {
  id: 'p',
  date: new Date(date),
  durationSec: 3600,
  tss: 60,
  type: 'Ride',
  completed: false,
  completedWorkouts: [],
  structuredWorkout: null,
  trainingWeek: { endDate: new Date('2099-12-27'), block: { plan: { status: 'ACTIVE' } } }
}
const proposal = {
  id: 'proposal',
  kind: 'UNWELL',
  status: 'OPEN',
  createdAt: new Date('2099-12-23T07:00Z'),
  changes: [
    {
      workoutId: 'p',
      type: 'Ride',
      date,
      action: 'SHORTEN',
      fromSec: 3600,
      toSec: 2100,
      fromTss: 60,
      toTss: 35
    }
  ]
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2099-12-23T09:00Z') })
  db.planProposal.findFirst.mockResolvedValue(proposal)
  db.planProposal.updateMany.mockResolvedValue({ count: 1 })
  db.plannedWorkout.findMany.mockResolvedValue([original])
  db.plannedWorkout.findFirst.mockResolvedValue(original)
  db.plannedWorkout.update.mockResolvedValue(original)
  db.$transaction.mockImplementation((fn) => fn(db))
})
afterEach(() => vi.useRealTimers())
it.each(['before', 'during'])('keeps an edit %s proposal acceptance', async (when) => {
  // Another load before that only gives new numbers, another duration ends the suggestion.
  const changed = when === 'before' ? { ...original, durationSec: 4200 } : { ...original, tss: 90 }
  if (when === 'before') db.plannedWorkout.findMany.mockResolvedValue([changed])
  else db.plannedWorkout.findFirst.mockResolvedValueOnce(original).mockResolvedValue(changed)
  const attempt = answerPlanProposal('u', 'UTC', 'proposal', 'accept')
  await expect(attempt).rejects.toBeInstanceOf(H3Error)
  await expect(attempt).rejects.toMatchObject({
    statusCode: 409
  })
  expect(db.plannedWorkout.update).not.toHaveBeenCalled()
  expect(db.plannedWorkout.updateMany).not.toHaveBeenCalled()
})

it('restores a previously empty load on undo', async () => {
  const empty = { ...original, tss: null }
  const pending = {
    ...proposal,
    changes: proposal.changes.map((c) => ({ ...c, fromTss: null, toTss: null }))
  }
  db.planProposal.findFirst.mockResolvedValue(pending)
  db.plannedWorkout.findMany.mockResolvedValue([empty])
  db.plannedWorkout.findFirst.mockResolvedValue(empty)
  db.plannedWorkout.update.mockResolvedValue(empty)
  await answerPlanProposal('u', 'UTC', 'proposal', 'accept')
  const { before, answeredAt } = db.planProposal.update.mock.calls.at(-1)![0].data
  expect(before[0]).toMatchObject({ durationSec: 3600, tss: null })
  db.planProposal.findFirst.mockResolvedValue({
    ...pending,
    status: 'ACCEPTED',
    answeredAt,
    before
  })
  const shortened = { ...empty, durationSec: 2100 }
  db.plannedWorkout.findMany.mockResolvedValue([shortened])
  db.plannedWorkout.findFirst.mockResolvedValue(shortened)
  await answerPlanProposal('u', 'UTC', 'proposal', 'undo')
  expect(db.plannedWorkout.update.mock.calls.at(-1)![0].data).toMatchObject({
    durationSec: 3600,
    tss: null
  })
})

it('does not undo a shortening after the sport was changed', async () => {
  await answerPlanProposal('u', 'UTC', 'proposal', 'accept')
  const { before, answeredAt } = db.planProposal.update.mock.calls.at(-1)![0].data
  db.planProposal.findFirst.mockResolvedValue({
    ...proposal,
    status: 'ACCEPTED',
    answeredAt,
    before
  })
  const run = { ...original, type: 'Run', durationSec: 2100, tss: 35 }
  db.plannedWorkout.findMany.mockResolvedValue([run])
  db.plannedWorkout.findFirst.mockResolvedValue(run)
  db.plannedWorkout.update.mockClear()
  db.plannedWorkout.updateMany.mockClear()

  await expect(answerPlanProposal('u', 'UTC', 'proposal', 'undo')).rejects.toMatchObject({
    statusCode: 409
  })
  expect(db.plannedWorkout.update).not.toHaveBeenCalled()
  expect(db.plannedWorkout.updateMany).not.toHaveBeenCalled()
})

it.each([
  ['without steps', null],
  ['with steps', { steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.7 } }] }]
])('undoes the shortening of a session %s that moved indoors', async (_name, steps) => {
  await answerPlanProposal('u', 'UTC', 'proposal', 'accept')
  const { before, answeredAt } = db.planProposal.update.mock.calls.at(-1)![0].data
  db.planProposal.findFirst.mockResolvedValue({
    ...proposal,
    status: 'ACCEPTED',
    answeredAt,
    before: [{ ...before[0], structuredWorkout: steps }]
  })
  const indoors = {
    ...original,
    type: 'VirtualRide',
    durationSec: 2100,
    structuredWorkout: steps,
    tss: 35,
    ...before[0].after
  }
  db.plannedWorkout.findMany.mockResolvedValue([indoors])
  db.plannedWorkout.findFirst.mockResolvedValue(indoors)
  db.plannedWorkout.update.mockClear()
  db.plannedWorkout.updateMany.mockReset().mockResolvedValue({ count: 1 })

  await answerPlanProposal('u', 'UTC', 'proposal', 'undo')

  const restored = { data: expect.objectContaining({ durationSec: 3600 }) }
  if (steps) {
    expect(db.plannedWorkout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        ...restored,
        where: expect.objectContaining({ type: 'VirtualRide' })
      })
    )
  } else {
    expect(db.plannedWorkout.update).toHaveBeenCalledWith(expect.objectContaining(restored))
  }
})

it('returns a stale conflict when a concurrent change prevents undo', async () => {
  db.planProposal.findFirst.mockResolvedValue({
    ...proposal,
    status: 'ACCEPTED',
    answeredAt: new Date(),
    changes: [{ action: 'SKIP', workoutId: 'p', date }]
  })
  db.plannedWorkout.findMany.mockResolvedValue([{ ...original, completionStatus: 'SKIPPED' }])
  db.plannedWorkout.updateMany.mockResolvedValue({ count: 0 })
  const attempt = answerPlanProposal('u', 'UTC', 'proposal', 'undo')
  await expect(attempt).rejects.toBeInstanceOf(H3Error)
  await expect(attempt).rejects.toMatchObject({
    statusCode: 409,
    message: expect.stringContaining('plan has changed')
  })
  expect(db.plannedWorkout.updateMany).toHaveBeenCalledOnce()
})

it.each([
  ['a recording that was just matched', { completedWorkouts: [{ id: 'w' }] }],
  ['a completion', { completed: true }],
  ['a skip', { completionStatus: 'SKIPPED' }]
])('does not shorten a session after %s', async (_name, change) => {
  db.plannedWorkout.findFirst
    .mockResolvedValueOnce(original)
    .mockResolvedValue({ ...original, ...change })
  await expect(answerPlanProposal('u', 'UTC', 'proposal', 'accept')).rejects.toMatchObject({
    statusCode: 409
  })
  expect(db.plannedWorkout.update).not.toHaveBeenCalled()
})
