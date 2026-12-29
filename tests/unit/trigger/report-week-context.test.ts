import { beforeEach, expect, it, vi } from 'vitest'
import { runGenerateReport } from '../../../trigger/generate-report'
import { generateWeeklyReportTask } from '../../../trigger/generate-weekly-report'

const h = vi.hoisted(() => ({
  generate: vi.fn(),
  planned: vi.fn(),
  notes: vi.fn(),
  findReport: vi.fn(),
  previous: vi.fn(),
  update: vi.fn(),
  workouts: vi.fn(),
  summary: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  AbortTaskRunError: Error,
  task: (config: unknown) => config,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: h.generate,
  buildWorkoutSummary: h.summary,
  buildMetricsSummary: () => ''
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiPersona: 'Supportive', aiModelPreference: 'flash' })
}))
vi.mock('../../../server/utils/readiness-scale', () => ({ getReadinessScale: async () => null }))
vi.mock('../../../server/utils/ai-consent', () => ({ allowsAutomaticAi: () => true }))
vi.mock('../../../server/utils/notifications', () => ({
  createUserNotification: async () => ({ id: 'n' })
}))
vi.mock('../../../server/utils/expo-push', () => ({ sendExpoPushToUser: vi.fn() }))
vi.mock('../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'America/Los_Angeles'
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: h.workouts }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: async () => [] }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (w: unknown) => w
}))
vi.mock('../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 70 }) }
}))
vi.mock('../../../server/utils/db', () => {
  const report = {
    update: h.update,
    updateMany: h.update,
    findUnique: h.findReport,
    findFirst: h.previous
  }
  return {
    prisma: {
      user: {
        findUnique: async () => ({
          language: 'Japanese',
          aiWeeklySummaryEnabled: true,
          aiConsentGranted: true
        })
      },
      report,
      calendarNote: { findMany: h.notes },
      plannedWorkout: { findMany: h.planned },
      planProposal: { findMany: async () => [] },
      goal: { findMany: async () => [] },
      $transaction: (run: (client: unknown) => unknown) =>
        run({ report, reportWorkout: { createMany: vi.fn() } })
    }
  }
})

const scores = () => ({
  type: 'object',
  properties: { overall: { type: 'number' }, consistency: { type: 'number' } },
  required: ['overall', 'consistency']
})
const weeklyTemplate = {
  id: '00000000-0000-0000-0000-000000000002',
  isSystem: true,
  name: 'Weekly Training Analysis',
  inputConfig: { sources: [] },
  outputConfig: { promptTemplate: 'Week.', schema: { properties: { scores: scores() } } }
}

const runTemplate = async () => {
  h.findReport.mockResolvedValue({
    id: 'r',
    status: 'PENDING',
    dateRangeEnd: new Date('2026-11-08T20:00:00Z'),
    template: weeklyTemplate
  })
  await runGenerateReport({ userId: 'u', reportId: 'r' })
  return { prompt: h.generate.mock.calls[0]![0], schema: h.generate.mock.calls[0]![1] }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.update.mockResolvedValue({ count: 1 })
  h.generate.mockResolvedValue({
    title: 'Week',
    executive_summary: 'Solid',
    sections: [{ analysis_points: ['Steady'] }],
    scores: { overall: 7, consistency: 3 }
  })
  h.planned.mockResolvedValue([])
  h.notes.mockResolvedValue([])
  h.workouts.mockResolvedValue([])
  h.previous.mockResolvedValue(null)
  h.summary.mockReturnValue('')
})

it('asks a manual weekly report without a plan for no consistency score', async () => {
  const { prompt, schema } = await runTemplate()

  expect(prompt).toContain('No sessions were planned')
  expect(prompt).toContain('Preferred Language: Japanese')
  expect(schema.properties.scores.required).toEqual(['overall'])
  expect(h.update.mock.calls.at(-1)![0].data.consistencyScore).toBeNull()
})

it('tells a manual weekly report about the plan and illness', async () => {
  h.planned.mockResolvedValue([
    {
      id: 'p',
      date: new Date('2026-11-04T00:00:00Z'),
      title: 'Intervals',
      type: 'Run',
      completedWorkouts: []
    }
  ])
  h.notes.mockResolvedValue([
    { category: 'SICK', title: 'Flu', startDate: new Date('2026-11-03T00:00:00Z'), endDate: null }
  ])
  h.notes.mockResolvedValue([
    { category: 'SICK', title: 'Flu', startDate: new Date('2026-11-04T00:00:00Z') }
  ])

  const { prompt, schema } = await runTemplate()

  expect(prompt).toContain('Intervals (Run) - NOT DONE, excused by illness or injury')
  expect(prompt).toContain('SICK, 2026-11-04: Flu')
  expect(schema.properties.scores.required).toContain('consistency')
})

const runAutomatic = async (at: string) => {
  vi.useFakeTimers({ now: new Date(at) })
  try {
    await (generateWeeklyReportTask as any).run({ userId: 'u', reportId: 'r', automatic: true })
  } finally {
    vi.useRealTimers()
  }
}

it('says where the data of an automatic report ends', async () => {
  h.findReport.mockResolvedValue({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-11-09T03:00:00Z')
  })
  h.workouts.mockResolvedValue([{ id: 'w', type: 'Run', durationSec: 60, date: new Date() }])

  await runAutomatic('2026-11-09T03:15:00Z')

  expect(h.generate.mock.calls[0]![0]).toContain('DATA CUT-OFF: Sunday 2026-11-08 19:15')
  const { analysisJson } = h.update.mock.calls.at(-1)![0].data
  expect(analysisJson.data_cutoff).toBe('2026-11-09T03:15:00.000Z')
  expect(analysisJson.record_figures).toEqual({
    w: ['Run', 60, null, null, 0, null, null, null, null]
  })
})

it('notes when a delayed report read its data, without calling the week unfinished', async () => {
  h.findReport.mockResolvedValue({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-11-09T03:00:00Z')
  })
  h.workouts.mockResolvedValue([{ id: 'w', type: 'Run', durationSec: 60, date: new Date() }])

  await runAutomatic('2026-11-09T08:15:00Z')

  expect(h.generate.mock.calls[0]![0]).not.toContain('DATA CUT-OFF')
  expect(h.update.mock.calls.at(-1)![0].data.analysisJson.data_cutoff).toBe(
    '2026-11-09T08:15:00.000Z'
  )
})

it("takes up what came in after last week's automatic report", async () => {
  h.findReport.mockResolvedValue({
    updatedAt: new Date(),
    dateRangeEnd: new Date('2026-11-16T03:00:00Z')
  })
  h.previous.mockResolvedValue({
    analysisJson: { data_cutoff: '2026-11-09T03:15:00Z' },
    dateRangeStart: new Date('2026-11-02T08:00:00Z'),
    workouts: [{ workoutId: 'seen', workout: { duplicateOf: null } }]
  })
  const week = [{ id: 'w', type: 'Run', durationSec: 60, date: new Date() }]
  h.workouts
    .mockResolvedValueOnce(week)
    .mockResolvedValueOnce([{ id: 'seen' }, { id: 'late-race' }])
  h.summary.mockImplementation((list: { id: string }[]) => list.map(({ id }) => id).join(','))

  await runAutomatic('2026-11-16T03:15:00Z')

  // A report that was asked for in between says nothing about where its data ends.
  expect(h.previous.mock.calls[0]![0].where.analysisJson).toEqual({
    path: ['data_cutoff'],
    string_contains: 'T'
  })
  expect(h.workouts.mock.calls[1]![1]).toMatchObject({
    startDate: new Date('2026-11-02T08:00:00Z'),
    endDate: new Date('2026-11-09T07:59:59.999Z'),
    where: { createdAt: { gte: new Date('2026-11-09T03:15:00Z') } }
  })
  expect(h.generate.mock.calls[0]![0]).toMatch(/AFTER LAST WEEK'S REPORT[^\n]*\nlate-race\n/)
})
