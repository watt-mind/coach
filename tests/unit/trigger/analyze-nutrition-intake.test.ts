import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runAnalyzeNutrition } from '../../../trigger/analyze-nutrition'

const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  workouts: vi.fn(async (_args: any): Promise<object[]> => []),
  generate: vi.fn(),
  updateAnalysis: vi.fn(async (_id: string, _from: string[], _data: unknown, _where?: any) => true),
  markOutdated: vi.fn(),
  checkQuota: vi.fn(),
  releaseUsage: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    userNutritionSettings: {
      findUnique: vi.fn(async () => ({ foodAllergies: ['PEANUTS'] }))
    },
    workout: { findMany: mocks.workouts },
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
  getUserAiSettings: vi.fn(async () => ({
    nutritionTrackingEnabled: true,
    aiAutoAnalyzeNutrition: true
  }))
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByIdInternal: vi.fn(async () => ({ ...mocks.row })),
    updateStatus: vi.fn(),
    updateAnalysis: mocks.updateAnalysis,
    markAnalysisOutdated: mocks.markOutdated
  }
}))

const run = { title: 'Long run', type: 'Run', durationSec: 5400, tss: 95 }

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
    mocks.workouts.mockResolvedValue([run])
  })

  it('counts workouts over the whole local day', async () => {
    await runAnalyzeNutrition({ nutritionId: 'n1' })

    expect(mocks.workouts.mock.calls[0]![0].where.date).toEqual({
      gte: new Date('2026-07-20T04:00:00.000Z'),
      lte: new Date('2026-07-21T03:59:59.999Z')
    })
    expect(mocks.generate).toHaveBeenCalled()
  })

  const SCORES = ['overall', 'macro_balance', 'quality', 'adherence', 'hydration']
  const FULL_DAY = {
    calories: 2000,
    caloriesGoal: 2500,
    protein: 100,
    carbs: 250,
    fat: 60,
    waterMl: 2000,
    lunch: [{ name: 'Rice', calories: 2000 }]
  }

  it.each<[string, object, string[]]>([
    ['a workout alone', {}, []],
    ['notes alone', { notes: 'Stomach upset' }, []],
    ['water alone', { calories: 0, protein: 0, carbs: 0, fat: 0, waterMl: 2000 }, ['hydration']],
    [
      'calories alone',
      { calories: 2000, caloriesGoal: 2500, protein: 0, carbs: 0, fat: 0 },
      ['overall', 'adherence']
    ],
    ['a logged day', FULL_DAY, SCORES]
  ])('asks for and saves only the scores that %s supports', async (_name, day, supported) => {
    Object.assign(mocks.row, day)
    const scores = Object.fromEntries(
      SCORES.flatMap((key) => [
        [key, 5],
        [`${key}_explanation`, 'Because.']
      ])
    )
    mocks.generate.mockResolvedValue({ ...analysis, scores })

    await runAnalyzeNutrition({ nutritionId: 'n1' })

    const [prompt, schema] = mocks.generate.mock.lastCall!
    const asked = schema.properties.scores?.required ?? []
    expect(asked.filter((key: string) => SCORES.includes(key))).toEqual(supported)
    expect(schema.required.includes('scores')).toBe(supported.length > 0)
    expect(prompt.includes('### Not Assessable')).toBe(supported.length < SCORES.length)

    const saved = mocks.updateAnalysis.mock.lastCall![2] as any
    const value = (key: string) => (supported.includes(key) ? 5 : null)
    expect(saved).toMatchObject({
      overallScore: value('overall'),
      macroBalanceScore: value('macro_balance'),
      qualityScore: value('quality'),
      adherenceScore: value('adherence'),
      hydrationScore: value('hydration'),
      hydrationStatusExplanation: supported.includes('hydration') ? 'Because.' : null
    })
    expect(Object.keys(saved.aiAnalysisJson.scores)).toHaveLength(supported.length * 2)
  })

  it('tells the model about the training and the notes of the day', async () => {
    mocks.row.notes = 'Stomach upset'
    await runAnalyzeNutrition({ nutritionId: 'n1' })

    const prompt = mocks.generate.mock.lastCall![0]
    expect(prompt).toContain('- Long run (Run, 90 min, 95 TSS)')
    expect(prompt).toContain('Stomach upset')
    expect(prompt).toContain('- Food allergies: PEANUTS')
    expect(prompt).toContain('it does not mean that they ate nothing')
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
      '**Total Logged**: 1 food items in 1 of the 4 meal categories'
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

  it('saves a result when the food was only written again (CW-1521)', async () => {
    // Such a write leaves the status, so a dropped result would leave the day in progress
    mocks.row.lunch = [{ id: 'i1', product_name: 'Rice', calories: 200 }]
    mocks.generate.mockImplementation(async () => {
      mocks.row.lunch = [{ calories: 200, name: 'Rice', product_name: 'Rice', id: 'i1' }]
      return analysis
    })
    const result = await runAnalyzeNutrition({ nutritionId: 'n1' })
    expect(result).toMatchObject({ success: true })
    expect(result).not.toHaveProperty('reason')
  })

  it.each<[string, () => void, boolean]>([
    ['a new target', () => (mocks.row.caloriesGoal = 2100), true],
    ['another note', () => (mocks.row.notes = 'Fine again'), true],
    ['a removed workout', () => mocks.workouts.mockResolvedValue([]), true],
    ['a note with other spacing', () => (mocks.row.notes = 'Stomach  upset '), false],
    ['a target that was unknown before', () => (mocks.row.fatGoal = 70), false]
  ])('compares the day again when it is done: %s', async (_name, change, isDropped) => {
    Object.assign(mocks.row, { calories: 2000, caloriesGoal: 2500, notes: 'Stomach upset' })
    mocks.generate.mockImplementation(async () => {
      change()
      return analysis
    })
    const result = await runAnalyzeNutrition({ nutritionId: 'n1' })

    expect((result as any).reason).toBe(isDropped ? 'SUPERSEDED' : undefined)
    // Nothing else resets the status, unlike for a change of the food
    expect(mocks.markOutdated.mock.calls).toEqual(isDropped ? [['n1', ['PROCESSING']]] : [])
  })

  it.each([
    ['an automatic run', { source: 'AUTOMATIC' as const }, 1],
    ['a request of the athlete', {}, 0]
  ])('leaves a changed day to the next import only after %s', async (_name, payload, resets) => {
    Object.assign(mocks.row, { calories: 2000, caloriesGoal: 2500 })
    mocks.generate.mockImplementation(async () => {
      mocks.row.caloriesGoal = 2100
      return analysis
    })
    const result = await runAnalyzeNutrition({ nutritionId: 'n1', ...payload })

    expect((result as any).reason).toBe('SUPERSEDED')
    const reset = ['n1', ['OUTDATED'], { aiAnalysisStatus: 'NOT_STARTED' }]
    const calls = mocks.updateAnalysis.mock.calls.filter(([, from]) => from[0] === 'OUTDATED')
    expect(calls).toEqual(resets ? [reset] : [])
  })

  describe('an edit right before the save', () => {
    /** The conditional write, of which the last one finds the day changed. */
    const editBeforeSave = (edit: () => void) => {
      let isEdited = false
      mocks.updateAnalysis.mockImplementation(async (_id, _from, _data, where) => {
        if (!where) return true
        if (!isEdited) edit()
        isEdited = true
        return Object.entries(where).every(([key, value]) => mocks.row[key] === value)
      })
    }
    const saves = () => mocks.updateAnalysis.mock.calls.filter(([, , , where]) => where)

    beforeEach(() => {
      Object.assign(mocks.row, {
        aiAnalysisStatus: 'PROCESSING',
        calories: 2000,
        caloriesGoal: 2500,
        notes: 'Stomach upset'
      })
    })
    afterEach(() => {
      mocks.updateAnalysis.mockImplementation(async () => true)
    })

    it.each<[string, () => void]>([
      ['the note', () => (mocks.row.notes = 'Fine again')],
      ['a goal', () => (mocks.row.caloriesGoal = 2100)]
    ])('that replaces %s drops the result', async (_name, edit) => {
      editBeforeSave(edit)
      await expect(
        runAnalyzeNutrition({ nutritionId: 'n1', source: 'AUTOMATIC' })
      ).resolves.toMatchObject({ reason: 'SUPERSEDED' })

      expect(saves()).toHaveLength(1)
      expect(mocks.markOutdated.mock.calls).toEqual([['n1', ['PROCESSING']]])
      expect(mocks.updateAnalysis.mock.lastCall).toEqual([
        'n1',
        ['OUTDATED'],
        { aiAnalysisStatus: 'NOT_STARTED' }
      ])
      expect(mocks.generate).toHaveBeenCalledTimes(1)
    })

    it('that only changes the spacing keeps it', async () => {
      editBeforeSave(() => (mocks.row.notes = 'Stomach  upset'))
      await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).resolves.not.toHaveProperty('reason')
      expect(saves()).toHaveLength(2)
      expect(mocks.generate).toHaveBeenCalledTimes(1)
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
    mocks.workouts.mockResolvedValue([])
    Object.assign(mocks.row, { calories: null, protein: 25, carbs: 100 })

    await expect(runAnalyzeNutrition({ nutritionId: 'n1' })).resolves.toMatchObject({
      nutritionId: 'n1'
    })
  })

  it.each([
    ['an empty day', 'EMPTY_DAY', () => mocks.workouts.mockResolvedValueOnce([])],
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

  it('tells when each item was eaten, and does not call a category a meal', async () => {
    mocks.row.snacks = [
      { name: 'Banana', calories: 100, logged_at: '2026-07-20T13:15:00.000Z' },
      { name: 'Bar', calories: 200, logged_at: '2026-07-20 16:30:00' },
      { name: 'Nuts', calories: 150 }
    ]
    await runAnalyzeNutrition({ nutritionId: 'n1' })
    const prompt = mocks.generate.mock.lastCall![0]
    expect(prompt).toContain('1. Banana at 09:15\n')
    expect(prompt).toContain('2. Bar at 16:30\n')
    expect(prompt).toContain('3. Nuts\n')
    expect(prompt).toContain('3 food items in 1 of the 4 meal categories')
  })
})
