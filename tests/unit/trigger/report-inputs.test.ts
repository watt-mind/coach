import { it, expect, vi } from 'vitest'
import { generateWeeklyReportTask } from '../../../trigger/generate-weekly-report'
import { analyzeLast3WorkoutsTask } from '../../../trigger/analyze-last-3-workouts'

// No body measurements: the profile weight is the current one
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const { workouts, wellness, generate } = vi.hoisted(() => ({
  workouts: vi.fn(),
  wellness: vi.fn(async () => []),
  generate: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (x: any) => x,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    report: { update: vi.fn() },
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
it('attributes the three-workout analysis to its report', async () => {
  workouts.mockResolvedValueOnce([{ type: 'Ride', durationSec: 3600, date: new Date() }])
  generate.mockRejectedValueOnce(new Error('stop after recording usage'))
  await expect((analyzeLast3WorkoutsTask as any).run(payload)).rejects.toThrow(
    'stop after recording usage'
  )
  expect(generate.mock.calls[0]?.[3]).toMatchObject({ entityType: 'Report', entityId: 'r' })
})
