import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runAnalyzeNutrition } from '../../../trigger/analyze-nutrition'

const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  workoutCount: vi.fn(async (_args: any) => 1),
  generate: vi.fn(),
  updateAnalysis: vi.fn(async (_id: string, _from: string[], _data: unknown) => true),
  checkQuota: vi.fn(),
  releaseUsage: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workout: { count: mocks.workoutCount },
    user: { findUnique: vi.fn(async () => ({ language: 'English' })) }
  }
}))
vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn(async () => ({ plan: { dailyTotals: { fluid: 3200 } } }))
  }
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: mocks.generate }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: mocks.checkQuota }))
vi.mock('../../../server/utils/quotas/run-usage', () => ({ releaseRunUsage: mocks.releaseUsage }))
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
    mocks.workoutCount.mockResolvedValue(1)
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

  it.each([
    [{ dailyTotals: { fluid: 6000 } }, '3.0L / 6.0L goal of this day'],
    [null, '3.0L / 3.2L goal of this day']
  ])('measures the water against the goal of the day (plan %j)', async (fuelingPlan, line) => {
    mocks.row.waterMl = 3000
    mocks.row.fuelingPlan = fuelingPlan

    await runAnalyzeNutrition({ nutritionId: 'n1' })

    expect(mocks.generate.mock.lastCall![0]).toContain(line)
  })

  it('does not save over an entry that was reset meanwhile', async () => {
    await runAnalyzeNutrition({ nutritionId: 'n1' })

    expect(mocks.updateAnalysis.mock.lastCall![1]).not.toContain('NOT_STARTED')
  })

  it('drops a result for macros that changed during the generation', async () => {
    mocks.row.protein = 80
    mocks.generate.mockImplementation(async () => {
      mocks.row.protein = 130
      return analysis
    })

    await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).resolves.toMatchObject({
      reason: 'SUPERSEDED'
    })
  })

  describe('the allowance', () => {
    /** The model answers, which logs its usage. */
    const answer = (result: object, onAnswer = () => {}) =>
      mocks.generate.mockImplementation(async (_prompt, _schema, _model, tracking) => {
        await tracking.onUsageLogged('usage-1')
        onAnswer()
        return result
      })
    const released = {
      userId: 'u1',
      operation: 'nutrition_analysis',
      usageId: 'usage-1'
    }

    it('pays for a saved analysis', async () => {
      answer(analysis)
      await runAnalyzeNutrition({ nutritionId: 'n1' })
      expect(mocks.releaseUsage).not.toHaveBeenCalled()
    })

    it('gets back what an empty answer took', async () => {
      answer({ ...analysis, executive_summary: ' ' })
      await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).rejects.toThrow('empty')
      expect(mocks.releaseUsage.mock.calls).toEqual([[released]])
    })

    it('gets back what a result for earlier food took', async () => {
      answer(analysis, () => (mocks.row.calories = 900))
      await runAnalyzeNutrition({ nutritionId: 'n1' })
      expect(mocks.releaseUsage.mock.calls).toEqual([[released]])
    })

    it('gets back what a result took that a newer run replaced', async () => {
      answer(analysis)
      mocks.updateAnalysis.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      await runAnalyzeNutrition({ nutritionId: 'n1' })
      expect(mocks.releaseUsage.mock.calls).toEqual([[released]])
    })
  })

  it('analyses a rest day of which only macros are known', async () => {
    mocks.workoutCount.mockResolvedValue(0)
    Object.assign(mocks.row, { calories: null, protein: 25, carbs: 100 })

    await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).resolves.toMatchObject({
      nutritionId: 'n1'
    })
  })

  it.each([
    ['an empty day', 'EMPTY_DAY', () => mocks.workoutCount.mockResolvedValueOnce(0)],
    [
      'a used up allowance',
      'QUOTA_EXCEEDED',
      () => mocks.checkQuota.mockRejectedValueOnce(Object.assign(new Error(), { statusCode: 429 }))
    ]
  ])('keeps the reset of an edit when it stops at %s', async (_name, reason, arrange) => {
    arrange()
    await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).resolves.toMatchObject({ reason })
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.updateAnalysis).toHaveBeenCalledTimes(2)
    expect(mocks.updateAnalysis.mock.lastCall![1]).toEqual(['PROCESSING'])
  })

  it.each([
    [{ amount: 2, unit: 'piece' }, '(2 piece)'],
    [{ amount: 500, unit: 'ml' }, '(500 ml)'],
    [{ quantity: 'a handful' }, '(a handful)'],
    [{ entryType: 'HYDRATION', water_ml: 330 }, '(330 ml)'],
    [{ amount: 120, product_id: 'p', serving: 'piece', serving_quantity: 2 }, '(2 x piece, 120 g)'],
    [{ amount: 1, serving: 'portion', type: 'recipe_portion' }, '(1 portion)'],
    [{ amount: 1, serving: null, type: 'recipe_portion' }, '(1 servings)'],
    [{ amount: 80 }, '(80 g)']
  ])('states the portion of %j', async (item, portion) => {
    mocks.row.breakfast = [{ name: 'Food', calories: 100, ...item }]
    await runAnalyzeNutrition({ nutritionId: 'n1' })
    expect(mocks.generate.mock.lastCall![0]).toContain(`1. Food ${portion}\n`)
  })

  it('names an imported food as the athlete renamed it', async () => {
    mocks.row.breakfast = [{ name: 'Oat milk', product_name: 'Milk', calories: 100, amount: 80 }]
    await runAnalyzeNutrition({ nutritionId: 'n1' })
    expect(mocks.generate.mock.lastCall![0]).toContain('1. Oat milk (80 g)\n')
  })

  it('names a known zero and an unknown value apart', async () => {
    Object.assign(mocks.row, { calories: 300, protein: 60, carbs: 0, fat: null })
    await runAnalyzeNutrition({ nutritionId: 'n1' })
    expect(mocks.generate.mock.lastCall![0]).toContain('- **Carbohydrates**: 0g\n')
    expect(mocks.generate.mock.lastCall![0]).toContain('- **Fat**: Not tracked\n')
  })
})
