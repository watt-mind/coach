import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOGGED_FOOD_WHERE } from '../../../shared/nutrition-intake'

// No body measurements: the profile weight is the current one
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const {
  reportUpdate,
  reportUpdateMany,
  reportFindUnique,
  getWorkouts,
  getNutrition,
  getWellness,
  generateStructuredAnalysis
} = vi.hoisted(() => ({
  reportUpdate: vi.fn(),
  reportUpdateMany: vi.fn(),
  reportFindUnique: vi.fn(),
  getWorkouts: vi.fn(),
  getNutrition: vi.fn(),
  getWellness: vi.fn(),
  generateStructuredAnalysis: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    userNutritionSettings: { findUnique: vi.fn(async () => null) },
    user: { findUnique: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn(async (callback: any) =>
      callback({
        report: { update: reportUpdate },
        reportNutrition: { createMany: vi.fn() },
        reportWorkout: { createMany: vi.fn() }
      })
    ),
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
  wellnessRepository: { getForUser: getWellness }
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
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

async function run(context?: any, config: Record<string, unknown> = payload.config) {
  const { generateCustomReportTask } = await import('../../../trigger/generate-custom-report')
  return (generateCustomReportTask as any).run({ ...payload, config }, context)
}

describe('generateCustomReportTask', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    reportUpdate.mockResolvedValue({})
    reportFindUnique.mockResolvedValue({ dateRangeStart: new Date(), dateRangeEnd: new Date() })
    getWorkouts.mockResolvedValue([])
    getNutrition.mockResolvedValue([])
    getWellness.mockResolvedValue([])
  })

  it('fails the report without throwing or calling the model when there is no data', async () => {
    await expect(run()).resolves.toMatchObject({ success: false, reason: 'NO_DATA' })

    expect(reportUpdate).toHaveBeenLastCalledWith({
      where: { id: 'report-1', status: 'PROCESSING', updatedAt: expect.any(Date) },
      data: { status: 'FAILED' }
    })
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('counts trail and virtual runs as runs', async () => {
    await run(undefined, { dataType: 'workouts', workoutTypes: ['Run'] })

    expect(getWorkouts.mock.calls[0]![1].where.type.in).toEqual(
      expect.arrayContaining(['Run', 'TrailRun', 'VirtualRun'])
    )
  })

  it('dates workouts in the prompt by the athlete timezone', async () => {
    const { buildWorkoutSummary } = await import('../../../server/utils/gemini')
    getWorkouts.mockResolvedValue([{ id: 'w-1', date: new Date('2026-12-25T04:00:00Z') }])
    generateStructuredAnalysis.mockRejectedValue(new Error('stop'))

    await expect(run(undefined, { dataType: 'workouts' })).rejects.toThrow('stop')

    expect(buildWorkoutSummary).toHaveBeenCalledWith(
      expect.any(Array),
      'America/New_York',
      undefined,
      undefined
    )
  })

  it('counts and stores the period in the time zone of the request (CW-1508)', async () => {
    const { buildWorkoutSummary } = await import('../../../server/utils/gemini')
    const { generateCustomReportTask } = await import('../../../trigger/generate-custom-report')
    getWorkouts.mockResolvedValue([{ id: 'w-1', date: new Date('2026-12-25T04:00:00Z') }])
    generateStructuredAnalysis.mockResolvedValue({
      executive_summary: 'Good',
      sections: [{ analysis_points: ['Steady'] }]
    })

    await (generateCustomReportTask as any).run({
      ...payload,
      config: { dataType: 'workouts' },
      timezone: 'Pacific/Auckland'
    })

    expect(vi.mocked(buildWorkoutSummary).mock.calls[0]![1]).toBe('Pacific/Auckland')
    expect(reportUpdate.mock.lastCall![0].data.analysisJson.timezone).toBe('Pacific/Auckland')
  })

  it('still marks the report FAILED and rethrows other errors', async () => {
    getNutrition.mockResolvedValue([{ id: 'n-1', date: new Date() }])
    generateStructuredAnalysis.mockRejectedValue(new Error('Gemini unavailable'))

    await expect(run()).rejects.toThrow('Gemini unavailable')

    expect(reportUpdate).toHaveBeenLastCalledWith({
      where: { id: 'report-1', status: 'PROCESSING', updatedAt: expect.any(Date) },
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
    reportFindUnique.mockResolvedValueOnce(null)
    reportUpdate.mockRejectedValue(Object.assign(new Error('no record'), { code: 'P2025' }))

    await expect(run(attempt(1))).rejects.toMatchObject({ name: 'AbortTaskRunError' })
  })

  it('reads the wellness of the local day of the oldest workout', async () => {
    // The evening of 9 March in New York
    getWorkouts.mockResolvedValue([{ id: 'w-1', date: new Date('2026-03-10T01:30:00Z') }])
    generateStructuredAnalysis.mockRejectedValue(new Error('stop here'))

    const config = { dataType: 'workouts', timeframeType: 'count', count: 1 }
    await expect(run(undefined, config)).rejects.toThrow()

    expect(getWellness.mock.calls[0]![1].startDate).toEqual(new Date('2026-03-09T00:00:00Z'))
  })

  it('reads the workouts of the last logged nutrition days', async () => {
    getNutrition.mockResolvedValue([
      { id: 'n-2', date: new Date('2026-12-24T00:00:00Z'), calories: 2000 },
      { id: 'n-1', date: new Date('2026-12-22T00:00:00Z'), calories: 2300 }
    ])
    getWorkouts.mockResolvedValue([
      // The evening of the 24th in New York, then a day without food between the two
      { id: 'w-3', date: new Date('2026-12-25T02:00:00Z') },
      { id: 'w-2', date: new Date('2026-12-23T15:00:00Z') },
      { id: 'w-1', date: new Date('2026-12-22T15:00:00Z') }
    ])
    generateStructuredAnalysis.mockResolvedValue({
      executive_summary: 'Steady',
      sections: [{ analysis_points: ['Held power'] }]
    })

    await expect(
      run(undefined, { dataType: 'both', timeframeType: 'count', count: 2 })
    ).resolves.toMatchObject({ dataAnalyzed: { workouts: 2, nutrition: 2 } })

    expect(getNutrition.mock.calls[0]![1]).toMatchObject({
      where: LOGGED_FOOD_WHERE,
      limit: 2
    })
    expect(getWorkouts.mock.calls[0]![1]).toMatchObject({
      startDate: new Date('2026-12-22T05:00:00Z'),
      endDate: new Date('2026-12-25T04:59:59.999Z')
    })
    expect(getWorkouts.mock.calls[0]![1].limit).toBeUndefined()
  })

  it('starts a nutrition report on the athlete local day of its oldest record', async () => {
    getNutrition.mockResolvedValue([{ id: 'n-1', date: new Date('2026-01-10T00:00:00Z') }])
    generateStructuredAnalysis.mockResolvedValue({
      executive_summary: 'Steady',
      sections: [{ analysis_points: ['Held power'] }]
    })

    const config = { dataType: 'nutrition', timeframeType: 'count', count: 1 }
    await run(undefined, config).catch(() => {})

    // Midnight of 10 January in New York
    expect(reportUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ dateRangeStart: new Date('2026-01-10T05:00:00Z') })
      })
    )
  })
})
