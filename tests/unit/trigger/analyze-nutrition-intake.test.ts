import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runAnalyzeNutrition } from '../../../trigger/analyze-nutrition'

const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  workoutCount: vi.fn(async (_args: any) => 1),
  generate: vi.fn(),
  updateAnalysis: vi.fn(async (_id: string, _from: string[], _data: unknown) => true)
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workout: { count: mocks.workoutCount },
    user: { findUnique: vi.fn(async () => ({ language: 'English' })) }
  }
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: mocks.generate }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({ nutritionTrackingEnabled: true }))
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByIdInternal: vi.fn(async () => ({ ...mocks.row })),
    updateStatus: vi.fn(),
    updateAnalysis: mocks.updateAnalysis
  }
}))

const analysis = {
  title: 't',
  executive_summary: 's',
  sections: [],
  data_completeness: {},
  scores: {}
}

describe('nutrition analysis and the intake it describes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.row = { id: 'n1', userId: 'u1', date: new Date('2026-07-20T00:00:00Z') }
    mocks.generate.mockResolvedValue(analysis)
  })

  it('counts workouts over the whole local day', async () => {
    await runAnalyzeNutrition({ nutritionId: 'n1' })

    expect(mocks.workoutCount.mock.calls[0]![0].where.date).toEqual({
      gte: new Date('2026-07-20T04:00:00.000Z'),
      lte: new Date('2026-07-21T03:59:59.999Z')
    })
    expect(mocks.generate).toHaveBeenCalled()
  })

  it('drops a result for food that changed during the generation', async () => {
    mocks.generate.mockImplementation(async () => {
      mocks.row.lunch = [{ id: 'new' }]
      return analysis
    })

    await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).resolves.toMatchObject({
      reason: 'SUPERSEDED'
    })
    expect(mocks.updateAnalysis).toHaveBeenCalledTimes(1)
    expect(mocks.updateAnalysis.mock.calls[0]![2]).toEqual({ aiAnalysisStatus: 'PROCESSING' })
  })

  it('keeps the earlier analysis when the answer is empty', async () => {
    mocks.generate.mockResolvedValue({ ...analysis, executive_summary: ' ' })

    await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).rejects.toThrow('empty')
    for (const [, , data] of mocks.updateAnalysis.mock.calls) {
      expect(data).not.toHaveProperty('aiAnalysisJson')
    }
  })

  it('does not count plain water as a meal', async () => {
    const water = { name: 'Water', entryType: 'HYDRATION', water_ml: 500, calories: 0 }
    const promptWith = async (snacks: unknown[]) => {
      mocks.row.snacks = snacks
      await runAnalyzeNutrition({ nutritionId: 'n1' })
      return mocks.generate.mock.lastCall![0]
    }

    expect(await promptWith([water])).toContain('No meal data logged')
    expect(await promptWith([water, { ...water, name: 'Sports drink', carbs: 30 }])).toContain(
      '**Total Meals Logged**: 1 meals with 1 food items'
    )
  })

  it('does not save over an entry that was reset meanwhile', async () => {
    await runAnalyzeNutrition({ nutritionId: 'n1' })

    expect(mocks.updateAnalysis.mock.lastCall![1]).not.toContain('NOT_STARTED')
  })
})
