import { expect, it, vi } from 'vitest'
import { generateWeeklyReportTask } from '../../../trigger/generate-weekly-report'
import { fetchReportContext } from '../../../server/utils/report-engine'

const { generate, user, goals } = vi.hoisted(() => ({
  generate: vi.fn(),
  user: { id: 'u', ftp: 250, weight: 70 },
  goals: [
    {
      title: 'Raise FTP',
      type: 'PERFORMANCE',
      metric: 'ftp',
      priority: 'HIGH',
      currentValue: 220,
      targetValue: 260,
      targetDate: new Date('2026-12-31T00:00:00Z'),
      events: []
    },
    {
      title: 'Past goal',
      type: 'PERFORMANCE',
      priority: 'LOW',
      currentValue: null,
      targetDate: new Date('2026-12-01T00:00:00Z'),
      events: []
    }
  ]
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (x: any) => x,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    report: { update: vi.fn(), findUnique: async () => null },
    user: { findUnique: async () => ({ ...user }) },
    goal: { findMany: async () => goals }
  }
}))
vi.mock('../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: async () => [{ type: 'Ride', date: new Date() }] }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: async () => [] }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachZoneTimesToWorkouts: async (w: any) => w,
  attachStreamsToWorkouts: async (w: any) => w
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => null }
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiPersona: 'Supportive' })
}))
vi.mock('../../../server/utils/readiness-scale', () => ({
  getReadinessScale: async () => 'STANDARD'
}))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: generate,
  buildWorkoutSummary: () => '',
  buildMetricsSummary: () => ''
}))

it('gives the weekly summary the current FTP of an FTP goal', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  generate.mockRejectedValueOnce(new Error('stop after the prompt'))

  await expect(
    (generateWeeklyReportTask as any).run({ userId: 'u', reportId: 'r' })
  ).rejects.toThrow('stop after the prompt')
  vi.useRealTimers()

  expect(generate.mock.calls[0]![0]).toContain('(Current: 250)')
})

it('gives a manual report the same goals as the weekly summary', async () => {
  const context = await fetchReportContext(
    'u',
    { sources: [{ entity: 'goal', key: 'activeGoals', filter: { status: 'ACTIVE' } }] },
    new Date('2026-12-26T12:00:00Z')
  )

  expect(context.activeGoals).toMatchObject([{ title: 'Raise FTP', currentValue: 250 }])
  expect(context.activeGoals_context).not.toContain('Past goal')
})
