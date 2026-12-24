import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  reportUpdate,
  reportUpdateMany,
  reportFindUnique,
  getWorkouts,
  getNutrition,
  generateStructuredAnalysis
} = vi.hoisted(() => ({
  reportUpdate: vi.fn(),
  reportUpdateMany: vi.fn(),
  reportFindUnique: vi.fn(),
  getWorkouts: vi.fn(),
  getNutrition: vi.fn(),
  generateStructuredAnalysis: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn().mockResolvedValue({}) },
    report: { update: reportUpdate, updateMany: reportUpdateMany, findUnique: reportFindUnique }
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
  formatDateUTC: vi.fn(() => '2026-03-10')
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  AbortTaskRunError: class extends Error {
    override name = 'AbortTaskRunError'
  },
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: vi.fn((config) => config),
  queue: vi.fn((config) => config)
}))

const payload = { userId: 'user-1', reportId: 'report-1', config: { dataType: 'both' } }

async function run(context?: any) {
  const { generateCustomReportTask } = await import('../../../trigger/generate-custom-report')
  return (generateCustomReportTask as any).run(payload, context)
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
  const attempt = (number: number) => ({ ctx: { attempt: { number }, run: { maxAttempts: 3 } } })

  it.each([
    [1, 'PROCESSING'],
    [3, 'FAILED']
  ])('leaves the report after attempt %i of 3 as %s', async (number, status) => {
    let stored = 'PENDING'
    const store = async ({ data }: any) => {
      stored = data.status
      return { count: 1 }
    }
    reportUpdate.mockImplementation(store)
    reportUpdateMany.mockImplementation(store)
    getNutrition.mockResolvedValue([{ id: 'n-1', date: new Date() }])
    generateStructuredAnalysis.mockRejectedValue(new Error('Gemini unavailable'))

    await expect(run(attempt(number))).rejects.toThrow('Gemini unavailable')

    expect(stored).toBe(status)
  })

  it('does not repeat a report that is completed or deleted', async () => {
    reportUpdateMany.mockResolvedValue({ count: 0 })

    await expect(run(attempt(2))).resolves.toMatchObject({ skipped: true })

    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('aborts at once when the report is gone', async () => {
    reportUpdate.mockRejectedValue(Object.assign(new Error('no record'), { code: 'P2025' }))

    await expect(run(attempt(1))).rejects.toMatchObject({ name: 'AbortTaskRunError' })
  })
})
