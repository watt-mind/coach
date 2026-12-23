import { beforeEach, describe, expect, it, vi } from 'vitest'

const { reportUpdate, reportFindUnique, getWorkouts, getNutrition, generateStructuredAnalysis } =
  vi.hoisted(() => ({
    reportUpdate: vi.fn(),
    reportFindUnique: vi.fn(),
    getWorkouts: vi.fn(),
    getNutrition: vi.fn(),
    generateStructuredAnalysis: vi.fn()
  }))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn().mockResolvedValue({}) },
    report: { update: reportUpdate, findUnique: reportFindUnique }
  }
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis,
  buildWorkoutSummary: vi.fn(() => ''),
  buildMetricsSummary: vi.fn(() => '')
}))

vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: getWorkouts }
}))

vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: getNutrition }
}))

vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))

vi.mock('../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  formatUserDate: vi.fn(() => '2026-03-10')
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: vi.fn((config) => config),
  queue: vi.fn((config) => config)
}))

const payload = { userId: 'user-1', reportId: 'report-1', config: { dataType: 'both' } }

async function run() {
  const { generateCustomReportTask } = await import('../../../trigger/generate-custom-report')
  return (generateCustomReportTask as any).run(payload)
}

describe('generateCustomReportTask', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    reportUpdate.mockResolvedValue({})
    reportFindUnique.mockResolvedValue({ dateRangeStart: new Date(), dateRangeEnd: new Date() })
    getWorkouts.mockResolvedValue([])
    getNutrition.mockResolvedValue([])
  })

  it('fails the report without throwing or calling the model when there is no data', async () => {
    await expect(run()).resolves.toMatchObject({ success: false, reason: 'NO_DATA' })

    expect(reportUpdate).toHaveBeenLastCalledWith({
      where: { id: 'report-1' },
      data: { status: 'FAILED' }
    })
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('still marks the report FAILED and rethrows other errors', async () => {
    getNutrition.mockResolvedValue([{ id: 'n-1', date: new Date() }])
    generateStructuredAnalysis.mockRejectedValue(new Error('Gemini unavailable'))

    await expect(run()).rejects.toThrow('Gemini unavailable')

    expect(reportUpdate).toHaveBeenLastCalledWith({
      where: { id: 'report-1' },
      data: { status: 'FAILED' }
    })
  })
})
