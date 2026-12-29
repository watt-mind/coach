import { expect, it, vi } from 'vitest'
import { generateWeeklyReportTask } from '../../../trigger/generate-weekly-report'
import { fetchReportContext } from '../../../server/utils/report-engine'
import { prisma } from '../../../server/utils/db'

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

const { planned, notes } = vi.hoisted(() => ({
  planned: vi.fn(async (): Promise<any[]> => []),
  notes: vi.fn(async (): Promise<any[]> => [])
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (x: any) => x,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    calendarNote: { findMany: notes },
    plannedWorkout: { findMany: planned },
    planProposal: { findMany: async () => [] },
    report: {
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async () => ({ updatedAt: new Date(), dateRangeEnd: new Date() }))
    },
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

const summary = async () => {
  generate.mockClear()
  generate.mockResolvedValueOnce({ scores: { overall: 7, consistency: 3 } })
  await (generateWeeklyReportTask as any).run({ userId: 'u', reportId: 'r' }).catch(() => {})
  const [prompt, schema] = generate.mock.calls[0]!
  return { prompt, scores: schema.properties.scores }
}

it('leaves the adherence score out when nothing was planned', async () => {
  const { prompt, scores } = await summary()

  expect(prompt).toContain('No sessions were planned')
  expect(scores.required).not.toContain('consistency')
  expect(scores.properties).not.toHaveProperty('consistency_explanation')
})

it('gives the weekly summary what became of the planned sessions', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  const session = (title: string, date: string, values = {}) => ({
    id: title,
    title,
    type: 'Run',
    date: new Date(date),
    completedWorkouts: [],
    ...values
  })
  planned.mockResolvedValueOnce([
    session('Skipped run', '2026-12-22', { completionStatus: 'SKIPPED' }),
    session('Sick run', '2026-12-23')
  ])
  notes.mockResolvedValueOnce([
    { category: 'SICK', title: 'Flu', startDate: new Date('2026-12-23') }
  ])

  const { prompt, scores } = await summary()
  vi.useRealTimers()

  expect(prompt).toContain('- 2026-12-22: Skipped run (Run) - SKIPPED')
  expect(prompt).toContain('- 2026-12-23: Sick run (Run) - NOT DONE, excused by illness or injury')
  expect(prompt).toContain('- SICK, 2026-12-23: Flu')
  expect(scores.required).toContain('consistency')
})

it('does not grade consistency against a calendar note', async () => {
  planned.mockResolvedValueOnce([
    { type: 'Note', title: 'Remember shoes', date: new Date(), completedWorkouts: [] }
  ])
  const { prompt, scores } = await summary()
  expect(prompt).toContain('No sessions were planned')
  expect(scores.required).not.toContain('consistency')
})

it('counts the days to a goal from the day of the report', async () => {
  vi.useFakeTimers()
  // Requested on the deadline, run after midnight
  vi.setSystemTime(new Date('2027-01-01T00:00:30Z'))
  vi.mocked(prisma.report.findUnique).mockResolvedValueOnce({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-12-31T23:59:00Z')
  } as any)
  generate.mockClear()
  generate.mockRejectedValueOnce(new Error('stop after the prompt'))

  await (generateWeeklyReportTask as any).run({ userId: 'u', reportId: 'r' }).catch(() => {})
  vi.useRealTimers()

  expect(generate.mock.calls[0]![0]).toContain('| 0 days to target')
})
