import { beforeEach, describe, expect, it, vi } from 'vitest'

// No body measurements: the profile weight is the current one
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const mocks = vi.hoisted(() => ({
  workouts: vi.fn(),
  nutrition: vi.fn(),
  wellness: vi.fn(),
  generate: vi.fn()
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (config: unknown) => config,
  queue: (config: unknown) => config,
  tasks: { middleware: vi.fn(), onSuccess: vi.fn(), onFailure: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => {
  const tx = {
    report: { update: vi.fn() },
    reportWorkout: { createMany: vi.fn() },
    reportNutrition: { createMany: vi.fn() }
  }
  return {
    prisma: {
      userNutritionSettings: { findUnique: vi.fn(async () => null) },
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: 'America/Los_Angeles' }) },
      report: {
        update: vi.fn(),
        findUnique: vi.fn().mockResolvedValue({
          dateRangeStart: new Date('2026-07-20T07:00:00Z'),
          dateRangeEnd: new Date('2026-07-22T06:59:59.999Z')
        })
      },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx)
    }
  }
})
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generate,
  buildWorkoutSummary: (workouts: { title: string }[]) => workouts.map((w) => w.title).join('\n')
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: mocks.workouts }
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: mocks.nutrition }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: mocks.wellness }
}))

async function run(config: object) {
  const { generateCustomReportTask } = await import('../../../trigger/generate-custom-report')
  await (generateCustomReportTask as any).run({ userId: 'me', reportId: 'report', config })
  return mocks.generate.mock.calls[0]?.[0] as string
}

describe('custom report', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.wellness.mockResolvedValue([])
    mocks.nutrition.mockResolvedValue([])
    mocks.workouts.mockResolvedValue([])
    mocks.generate.mockResolvedValue({
      scores: {},
      executive_summary: 'Steady',
      sections: [{ analysis_points: ['Held power'] }]
    })
  })

  it('reports the real macros for the chosen calendar days', async () => {
    const date = new Date('2026-07-20T00:00:00Z')
    mocks.nutrition.mockResolvedValue([
      { id: 'n', date, calories: 2100, protein: 130, carbs: 260, fat: 70 }
    ])

    const prompt = await run({
      dataType: 'nutrition',
      timeframeType: 'range',
      startDate: '2026-07-20',
      endDate: '2026-07-21',
      analysisDepth: 'standard',
      focusArea: 'nutrition'
    })

    expect(prompt).toContain('2026-07-20 to 2026-07-21')
    expect(prompt).toContain('2026-07-20: 2100 cal | P: 130g | C: 260g | F: 70g')
    expect(mocks.nutrition.mock.calls[0]?.[1]).toMatchObject({
      startDate: date,
      endDate: new Date('2026-07-21T00:00:00Z')
    })
  })

  it('counts only workouts of the chosen types', async () => {
    const workout = (id: string, type: string) => ({
      id,
      type,
      title: id,
      date: new Date('2026-07-20T10:00:00Z'),
      durationSec: 3600
    })
    mocks.workouts.mockResolvedValue([workout('run-1', 'Run'), workout('run-2', 'Run')])

    const prompt = await run({
      dataType: 'workouts',
      timeframeType: 'count',
      count: 2,
      workoutTypes: ['Run'],
      analysisDepth: 'standard',
      focusArea: 'performance'
    })

    // The query picks them, however far back: no date floor to lose older ones.
    expect(mocks.workouts.mock.calls[0]?.[1]).toMatchObject({
      where: { type: { in: expect.arrayContaining(['Run', 'Running', 'TrailRun']) } },
      limit: 2,
      startDate: undefined
    })
    expect(prompt).toContain('run-2')
  })
})
