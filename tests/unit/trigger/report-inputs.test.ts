import { it, expect, vi } from 'vitest'
import { generateWeeklyReportTask } from '../../../trigger/generate-weekly-report'
import { analyzeLast3WorkoutsTask } from '../../../trigger/analyze-last-3-workouts'

// No body measurements: the profile weight is the current one
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const { workouts, wellness, generate, findReport, findProposals } = vi.hoisted(() => ({
  findProposals: vi.fn(async () => []),
  workouts: vi.fn(),
  wellness: vi.fn(async () => []),
  generate: vi.fn(),
  findReport: vi
    .fn()
    .mockImplementation(async () => ({ updatedAt: new Date(), dateRangeEnd: new Date() }))
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (x: any) => x,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    calendarNote: { findMany: async () => [] },
    plannedWorkout: { findMany: async () => [] },
    planProposal: { findMany: findProposals },
    report: {
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: findReport
    },
    user: { findUnique: async () => ({}) },
    goal: { findMany: async () => [] }
  }
}))
vi.mock('../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'America/New_York'
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: workouts }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: wellness }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachZoneTimesToWorkouts: async (w: any) => w
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn() }
}))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: generate,
  buildWorkoutSummary: () => ''
}))
const payload = { userId: 'u', reportId: 'r' }
it('queries weekly wellness by date and workouts by instant', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-03-10T12:00:00Z'))
    workouts.mockResolvedValueOnce([])
    await (generateWeeklyReportTask as any).run(payload)
    expect(workouts).toHaveBeenCalledWith(
      'u',
      expect.objectContaining({ startDate: new Date('2026-03-04T05:00:00Z') })
    )
    expect(wellness).toHaveBeenCalledWith(
      'u',
      expect.objectContaining({
        startDate: new Date('2026-03-04T00:00:00Z'),
        endDate: new Date('2026-03-10T00:00:00Z')
      })
    )
  } finally {
    vi.useRealTimers()
  }
})
it('covers the week of the request when the run starts after midnight', async () => {
  findReport.mockResolvedValueOnce({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-03-15T23:59:00Z')
  })
  workouts.mockClear().mockResolvedValueOnce([])
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-03-16T12:00:00Z'))
    await (generateWeeklyReportTask as any).run(payload)
  } finally {
    vi.useRealTimers()
  }
  expect(workouts).toHaveBeenCalledWith(
    'u',
    expect.objectContaining({
      startDate: new Date('2026-03-09T04:00:00Z'),
      endDate: new Date('2026-03-16T03:59:59.999Z')
    })
  )
})
it('reads the accepted moves from the local start of the first day', async () => {
  findReport.mockResolvedValueOnce({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-03-15T12:00:00Z')
  })
  workouts.mockResolvedValueOnce([{ type: 'Ride', durationSec: 3600, date: new Date() }])
  generate.mockRejectedValueOnce(new Error('stop'))
  await expect((generateWeeklyReportTask as any).run(payload)).rejects.toThrow()
  expect(findProposals).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ answeredAt: { gte: new Date('2026-03-09T04:00:00Z') } })
    })
  )
})
it('attributes the three-workout analysis to its report', async () => {
  workouts.mockResolvedValueOnce([{ type: 'Ride', durationSec: 3600, date: new Date() }])
  generate.mockRejectedValueOnce(new Error('stop after recording usage'))
  await expect((analyzeLast3WorkoutsTask as any).run(payload)).rejects.toThrow(
    'stop after recording usage'
  )
  expect(generate.mock.calls[0]?.[3]).toMatchObject({ entityType: 'Report', entityId: 'r' })
})
it('counts the week in the timezone it was scheduled in, not one moved to since', async () => {
  findReport.mockResolvedValueOnce({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-03-16T02:20:00Z')
  })
  workouts.mockClear().mockResolvedValueOnce([])

  await (generateWeeklyReportTask as any).run({ ...payload, timezone: 'America/Los_Angeles' })

  // Sunday evening there, and already Monday in New York.
  expect(workouts).toHaveBeenCalledWith(
    'u',
    expect.objectContaining({ startDate: new Date('2026-03-09T07:00:00Z') })
  )
})
