import { isWriteRefusal } from '../../../../server/utils/ai-tools/write-refusal'
import { generateText, type ModelMessage } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { resolveApprovalToolNamesForSelection } from '../../../../server/utils/chat/skills'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionTools } from '../../../../server/utils/ai-tools/nutrition'
import { nutritionRepository } from '../../../../server/utils/repositories/nutritionRepository'
import { plannedWorkoutRepository } from '../../../../server/utils/repositories/plannedWorkoutRepository'
import { metabolicService } from '../../../../server/utils/services/metabolicService'
import { mealRecommendationService } from '../../../../server/utils/services/mealRecommendationService'
import { nutritionPlanService } from '../../../../server/utils/services/nutritionPlanService'
import { getUserNutritionSettings } from '../../../../server/utils/nutrition/settings'
import {
  nutritionDatabaseService,
  normalizeFoodItem
} from '../../../../server/utils/services/nutritionDatabaseService'
import { extractFluidIntakeMl } from '../../../../server/utils/nutrition/hydration'
import { normalizeFluidFields } from '../../../../server/utils/nutrition/totals'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    auditLog: {
      create: vi.fn().mockResolvedValue(null)
    },
    user: {
      findUnique: vi.fn()
    },
    userNutritionSettings: {
      findUnique: vi.fn(async () => ({ foodAllergies: ['PEANUTS'] }))
    }
  }
}))

vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol.for('nutrition-conflict'),
  nutritionRepository: {
    updateWithVersionCheck: vi.fn(),
    getByDate: vi.fn(),
    getForUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    list: vi.fn()
  }
}))

vi.mock('../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn(),
    recloseDays: vi.fn(),
    getMetabolicStateForDate: vi.fn(),
    preloadMetabolicStateWindow: vi.fn(),
    getDailyTimeline: vi.fn(),
    getWaveRange: vi.fn()
  }
}))

vi.mock('../../../../server/utils/services/mealRecommendationService', () => ({
  mealRecommendationService: {
    getRecommendations: vi.fn()
  }
}))

vi.mock('../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: {
    getGroceryList: vi.fn(),
    lockMeal: vi.fn(),
    getLivePlan: vi.fn(),
    findPlanForDate: vi.fn(),
    markSavedMeals: vi.fn(),
    reconcileAfterChange: vi.fn()
  }
}))

vi.mock('../../../../server/utils/services/nutritionDatabaseService', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../server/utils/services/nutritionDatabaseService')
  >()),
  nutritionDatabaseService: {
    searchFoodDatabase: vi.fn(),
    lookupFoodBarcode: vi.fn()
  }
}))

vi.mock('../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

describe('nutrition chat tools', () => {
  const userId = 'user-123'
  const timezone = 'America/Chicago'
  const aiSettings = { aiRequireToolApproval: false } as any

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      mealPattern: null
    } as any)
    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([])
  })

  it('returns the fluid of the day with the totals of a logged meal (CW-1496)', async () => {
    const tools = nutritionTools(userId, timezone, aiSettings)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({
      id: 'nutrition-1',
      waterMl: 500
    } as any)
    vi.mocked(nutritionRepository.update).mockResolvedValue({
      id: 'nutrition-1',
      waterMl: 500
    } as any)

    const result = await (tools.log_nutrition_meal.execute as any)({
      date: '2026-03-10',
      meal_type: 'snacks',
      items: [{ name: 'Banana', calories: 100, carbs: 25, protein: 1, fat: 0 }]
    })

    expect(result.totals.water_ml).toBe(500)
  })

  it('returns current meal items from the normalized target meal slot', async () => {
    const tools = nutritionTools(userId, timezone, aiSettings)
    const createdItem = {
      id: 'item-1',
      name: '[Sport] Banana',
      calories: 100,
      protein: 1,
      carbs: 25,
      fat: 0,
      logged_at: '2026-03-10T14:00:00.000Z'
    }

    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({
      id: 'nutrition-1',
      snacks: [createdItem]
    } as any)
    vi.mocked(nutritionRepository.update).mockResolvedValue({
      id: 'nutrition-1',
      calories: 100,
      protein: 1,
      carbs: 25,
      fat: 0,
      snacks: [createdItem]
    } as any)

    const result = await (tools.log_nutrition_meal.execute as any)({
      date: '2026-03-10',
      meal_type: 'Sport',
      items: [
        {
          name: 'Banana',
          calories: 100,
          protein: 1,
          carbs: 25,
          fat: 0
        }
      ]
    })

    expect(result.current_meal_items).toEqual([createdItem])
  })

  it('anchors a custom slot to its own scheduled time, not the snack slot', async () => {
    // A custom slot is stored under 'snacks', but the meal pattern knows exactly when it happens.
    // Resolving the time from the bucket instead put the item hours away, and the timestamp drives
    // both the timeline and the metabolic simulation.
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      mealPattern: [
        { name: 'Breakfast', time: '07:00' },
        { name: 'Elevenses', time: '10:30' },
        { name: 'Snack', time: '16:00' }
      ]
    } as any)

    const tools = nutritionTools(userId, timezone, aiSettings)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1', snacks: [] } as any)
    vi.mocked(nutritionRepository.update).mockResolvedValue({ id: 'n1', snacks: [] } as any)

    await (tools.log_nutrition_meal.execute as any)({
      // A past date, so the time comes from the schedule rather than the clock.
      date: '2026-03-10',
      meal_type: 'Elevenses',
      items: [{ name: 'Scone', calories: 200, protein: 3, carbs: 30, fat: 8 }]
    })

    const created = vi.mocked(nutritionRepository.create).mock.calls[0]?.[0] as any
    const loggedAt = new Date(created.snacks[0].logged_at)

    // 10:30 America/Chicago on 2026-03-10 (CDT, UTC-5) is 15:30Z. The snack slot would be 21:00Z.
    expect(loggedAt.toISOString()).toBe('2026-03-10T15:30:00.000Z')
  })

  it('falls back to the bucket schedule when the slot is not in the pattern', async () => {
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      mealPattern: [
        { name: 'Breakfast', time: '07:00' },
        { name: 'Snack', time: '16:00' }
      ]
    } as any)

    const tools = nutritionTools(userId, timezone, aiSettings)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1', snacks: [] } as any)
    vi.mocked(nutritionRepository.update).mockResolvedValue({ id: 'n1', snacks: [] } as any)

    await (tools.log_nutrition_meal.execute as any)({
      date: '2026-03-10',
      meal_type: 'Sport',
      items: [{ name: 'Gel', calories: 100, protein: 0, carbs: 25, fat: 0 }]
    })

    const created = vi.mocked(nutritionRepository.create).mock.calls[0]?.[0] as any

    // 16:00 America/Chicago (CDT) is 21:00Z.
    expect(new Date(created.snacks[0].logged_at).toISOString()).toBe('2026-03-10T21:00:00.000Z')
  })

  it('rejects invalid dates for fueling recommendation and planning tools', async () => {
    const tools = nutritionTools(userId, timezone, aiSettings)

    const fueling = await (tools.get_fueling_recommendations.execute as any)({
      date: '2026-02-31'
    })
    const recommendations = await (tools.get_meal_recommendations.execute as any)({
      date: '2026-02-31'
    })
    const lockedMeal = await (tools.lock_meal_to_plan.execute as any)({
      date: '2026-02-31',
      window_type: 'PRE_WORKOUT',
      meal: { id: 'meal-1' }
    })

    expect(fueling.error_code).toBe('INVALID_CALENDAR_DATE')
    expect(recommendations.error_code).toBe('INVALID_CALENDAR_DATE')
    const plan = await (tools.create_nutrition_plan.execute as any)({
      start_date: '2026-02-28',
      end_date: '2026-02-31'
    })
    expect(isWriteRefusal(plan)).toBe(true)
    expect(isWriteRefusal(lockedMeal)).toBe(true)
    expect(lockedMeal.error_code).toBe('INVALID_CALENDAR_DATE')
    expect(plannedWorkoutRepository.list).not.toHaveBeenCalled()
    expect(mealRecommendationService.getRecommendations).not.toHaveBeenCalled()
    expect(nutritionPlanService.lockMeal).not.toHaveBeenCalled()
  })

  it('changes a planned meal only while it is the one that was read', async () => {
    const update = vi.fn(async () => ({}))
    ;(nutritionPlanService as any).updatePlanMealStatus = update
    const tools = nutritionTools('user-123', 'UTC', {} as any) as any
    const seen = { meal_id: 'meal-1', current_title: 'Oats' }

    await tools.swap_planned_meal.execute(
      { ...seen, current_status: 'PLANNED', meal: { title: 'Eggs', kcal: 200 } },
      {}
    )
    await tools.complete_planned_meal.execute({ ...seen, action: 'complete' }, {})

    expect(update.mock.calls).toEqual([
      [
        'user-123',
        'meal-1',
        'replace',
        { meal: { title: 'Eggs', kcal: 200 }, mealTitle: 'Oats', mealStatus: 'PLANNED' }
      ],
      ['user-123', 'meal-1', 'complete', { mealTitle: 'Oats' }]
    ])
  })

  it('asks for the exact meal window when one is named', async () => {
    const tools = nutritionTools(userId, 'UTC', aiSettings)
    vi.mocked(mealRecommendationService.getRecommendations).mockResolvedValueOnce({} as any)

    await (tools.get_meal_recommendations.execute as any)({
      date: '2026-02-20',
      window_type: 'PRE_WORKOUT',
      window_key: 'PRE_WORKOUT#2'
    })

    expect(vi.mocked(mealRecommendationService.getRecommendations).mock.lastCall![2]).toMatchObject(
      {
        windowType: 'PRE_WORKOUT#2'
      }
    )
  })

  it('formats naive local meal timestamps without adding a ghost hour', async () => {
    const tools = nutritionTools(userId, 'Europe/Brussels', aiSettings)

    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      {
        id: 'nutrition-1',
        date: new Date('2026-03-24T00:00:00.000Z'),
        calories: 1257,
        protein: 68,
        carbs: 139,
        fat: 47,
        fiber: null,
        sugar: null,
        waterMl: 750,
        breakfast: [],
        lunch: [
          {
            id: 'item-1',
            product_name: 'Roerei',
            logged_at: '2026-03-24 12:15:56'
          }
        ],
        dinner: [],
        snacks: [],
        aiAnalysis: null
      }
    ] as any)

    const result = await (tools.get_nutrition_log.execute as any)({
      start_date: '2026-03-24',
      end_date: '2026-03-24'
    })

    expect(result.entries[0].meals.lunch[0].logged_at_local).toBe('12:15')
  })

  it('rejects invalid dates for daily fueling status before calling metabolism services', async () => {
    const tools = nutritionTools(userId, timezone, aiSettings)

    const result = await (tools.get_daily_fueling_status.execute as any)({
      date: '2026-02-31'
    })

    expect(result.error_code).toBe('INVALID_CALENDAR_DATE')
    expect(metabolicService.getMetabolicStateForDate).not.toHaveBeenCalled()
    expect(metabolicService.getDailyTimeline).not.toHaveBeenCalled()
  })

  it('returns fueling windows in local clock time for AI consumption', async () => {
    const tools = nutritionTools(userId, 'Europe/Brussels', aiSettings)

    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      fuelingPlan: {
        windows: [
          {
            type: 'PRE_WORKOUT',
            startTime: '2026-03-24T13:00:00.000Z',
            endTime: '2026-03-24T15:00:00.000Z'
          },
          {
            type: 'INTRA_WORKOUT',
            startTime: '2026-03-24T15:00:00.000Z',
            endTime: '2026-03-24T16:30:00.000Z'
          }
        ]
      },
      caloriesGoal: 2721,
      carbsGoal: 367,
      proteinGoal: 126,
      fatGoal: 79
    } as any)

    const result = await (tools.get_fueling_recommendations.execute as any)({
      date: '2026-03-24'
    })

    expect(result.plan.windows).toEqual([
      expect.objectContaining({
        type: 'PRE_WORKOUT',
        startTime: '14:00',
        endTime: '16:00',
        startTimeUtc: '2026-03-24T13:00:00.000Z',
        endTimeUtc: '2026-03-24T15:00:00.000Z'
      }),
      expect.objectContaining({
        type: 'INTRA_WORKOUT',
        startTime: '16:00',
        endTime: '17:30',
        startTimeUtc: '2026-03-24T15:00:00.000Z',
        endTimeUtc: '2026-03-24T16:30:00.000Z'
      })
    ])
  })

  it('patches quantity and weight-style fields on logged items', async () => {
    const tools = nutritionTools(userId, timezone, aiSettings)
    const existingItem = {
      id: 'item-1',
      name: 'Sports Drink',
      quantity: '500 ml bottle',
      amount: 500,
      unit: 'ml',
      calories: 120,
      protein: 0,
      carbs: 30,
      fat: 0,
      water_ml: 500,
      logged_at: '2026-03-10T14:00:00.000Z'
    }

    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      id: 'nutrition-1',
      snacks: [existingItem]
    } as any)

    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, _at: Date, data: any) => ({ id: 'nutrition-1', ...data })
    )

    const result = await (tools.patch_nutrition_items.execute as any)({
      date: '2026-03-10',
      meal_type: 'snacks',
      updates: [
        {
          item_id: 'item-1',
          quantity: '750 ml bottle',
          amount: 750,
          unit: 'ml',
          water_ml: 750
        }
      ]
    })

    expect(vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]).toMatchObject({
      snacks: [
        expect.objectContaining({
          id: 'item-1',
          quantity: '750 ml bottle',
          amount: 750,
          unit: 'ml',
          water_ml: 750,
          fluidMl: 750,
          hydrationContributionMl: 750
        })
      ]
    })
    expect(result.totals.water_ml).toBe(750)
  })

  it.each([
    ['an increase', { water_ml: 750 }, 750],
    ['a decrease', { water_ml: 250 }, 250],
    ['another nutrient only', { calories: 10 }, 500]
  ])('keeps a stored drink consistent after %s', async (_label, change, expected) => {
    const tools = nutritionTools(userId, timezone, aiSettings)
    let row: any = {
      id: 'nutrition-1',
      snacks: [
        normalizeFluidFields({
          id: 'item-1',
          name: 'Water',
          calories: 0,
          water_ml: 500,
          logged_at: '2026-03-10T14:00:00.000Z'
        })
      ]
    }
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => row)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, _at: Date, data: any) => (row = { ...row, ...data })
    )

    const result = await (tools.patch_nutrition_items.execute as any)({
      date: '2026-03-10',
      meal_type: 'snacks',
      updates: [{ item_id: 'item-1', ...change }]
    })

    expect(row.snacks[0]).toMatchObject({
      ...change,
      water_ml: expected,
      fluidMl: expected,
      hydrationContributionMl: expected
    })
    expect(row.waterMl).toBe(expected)
    expect(result.totals.water_ml).toBe(expected)
  })

  it('drops the fluid of a drink that is replaced by food', async () => {
    const tools = nutritionTools(userId, 'UTC', aiSettings)
    let row: any = {
      id: 'nutrition-1',
      snacks: [{ id: 'item-1', name: 'Water', amount: 500, unit: 'ml', water_ml: 500 }]
    }
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => row)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, _at: Date, data: any) => (row = { ...row, ...data })
    )

    await (tools.patch_nutrition_items.execute as any)({
      date: '2026-03-10',
      meal_type: 'snacks',
      updates: [
        { item_id: 'item-1', replaced: true, name: 'Banana', amount: 120, unit: 'g', calories: 105 }
      ]
    })

    expect(row.snacks[0]).toMatchObject({ name: 'Banana', amount: 120, unit: 'g' })

    expect(row.snacks[0].fluidMl).toBe(0)
  })

  it.each([
    ['a macro-only correction', { calories: 700 }, '2026-01-11T04:00:00Z'],
    ['a new HH:mm time', { logged_at: '19:30' }, '2026-01-11T03:30:00.000Z']
  ])('keeps an evening item on its day after %s', async (_label, change, expected) => {
    const tools = nutritionTools(userId, 'America/Los_Angeles', aiSettings)
    let row: any = {
      id: 'nutrition-1',
      dinner: [{ id: 'item-1', name: 'Pasta', logged_at: '2026-01-11T04:00:00Z' }]
    }
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => row)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, _at: Date, data: any) => (row = { ...row, ...data })
    )

    await (tools.patch_nutrition_items.execute as any)({
      date: '2026-01-10',
      meal_type: 'dinner',
      updates: [{ item_id: 'item-1', ...change }]
    })

    expect(row.dinner[0].logged_at).toBe(expected)
  })
})

describe('extractFluidIntakeMl container vs. explicit volume double-counting (CW-69)', () => {
  it('does not add a container estimate on top of an explicit volume for the same drink', () => {
    expect(extractFluidIntakeMl('a 500ml bottle of water')).toBe(500)
  })

  it('falls back to a container estimate when no explicit volume is given', () => {
    expect(extractFluidIntakeMl('a bottle of water')).toBe(500)
  })

  it('sums independent entries instead of suppressing the second one', () => {
    expect(extractFluidIntakeMl('500ml + a glass of water')).toBe(750)
  })
})

describe('meal-plan SDK approval boundary (CW-848)', () => {
  const input = {
    date: '2026-03-10',
    window_type: 'PRE_WORKOUT',
    meal: { id: 'meal-1', name: 'Oats', carbs: 60 }
  }
  const messages: ModelMessage[] = [{ role: 'user', content: 'Lock this meal to my plan' }]
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 }
  }
  function model(callTool: boolean) {
    return new MockLanguageModelV3({
      doGenerate: async () => ({
        content: callTool
          ? [
              {
                type: 'tool-call' as const,
                toolCallId: 'lock-1',
                toolName: 'lock_meal_to_plan',
                input: JSON.stringify(input)
              }
            ]
          : [{ type: 'text' as const, text: 'Done' }],
        finishReason: {
          unified: callTool ? ('tool-calls' as const) : ('stop' as const),
          raw: undefined
        },
        usage,
        warnings: []
      })
    })
  }
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(nutritionPlanService.lockMeal).mockResolvedValue({ id: 'planned-1' } as any)
  })

  it.each([true, false])('selects approval tools with approval setting %s', async (required) => {
    const tools = nutritionTools('user-123', 'America/Chicago', {
      aiRequireToolApproval: required
    } as any)
    const names = await resolveApprovalToolNamesForSelection(tools, {
      useTools: true
    })
    expect(names.includes('lock_meal_to_plan')).toBe(required)
    expect(names).not.toContain('get_meal_recommendations')
    expect(tools.get_meal_recommendations.needsApproval).toBeUndefined()
  })

  it.each([true, false])(
    'holds pending writes and resumes approval=%s through the SDK',
    async (approved) => {
      const tools = nutritionTools('user-123', 'America/Chicago', {
        aiRequireToolApproval: true
      } as any)
      const pending = await generateText({ model: model(true), tools, messages })
      const request = pending.content.find((part) => part.type === 'tool-approval-request')
      expect(request).toBeDefined()
      expect(nutritionPlanService.lockMeal).not.toHaveBeenCalled()
      if (!request || request.type !== 'tool-approval-request')
        throw new Error('Missing approval request')
      const resumed = await generateText({
        model: model(false),
        tools,
        messages: [
          ...messages,
          ...pending.response.messages,
          {
            role: 'tool',
            content: [{ type: 'tool-approval-response', approvalId: request.approvalId, approved }]
          }
        ]
      })
      expect(nutritionPlanService.lockMeal).toHaveBeenCalledTimes(approved ? 1 : 0)
      if (approved) {
        expect(nutritionPlanService.lockMeal).toHaveBeenCalledWith(
          'user-123',
          new Date('2026-03-10T12:00:00.000Z'),
          input.window_type,
          input.meal
        )
      }
      expect(resumed.text).toBe('Done')
    }
  )

  it('executes without a prompt when approval is disabled', async () => {
    const tools = nutritionTools('user-123', 'America/Chicago', {
      aiRequireToolApproval: false
    } as any)
    const result = await generateText({ model: model(true), tools, messages })
    expect(result.content.some((part) => part.type === 'tool-approval-request')).toBe(false)
    expect(nutritionPlanService.lockMeal).toHaveBeenCalledTimes(1)
    expect(nutritionPlanService.lockMeal).toHaveBeenCalledWith(
      'user-123',
      new Date('2026-03-10T12:00:00.000Z'),
      input.window_type,
      input.meal
    )
  })
})

describe('lock_meal_to_plan for a window that is gone', () => {
  it('returns the reason instead of ending the turn', async () => {
    const message = 'This day has no PRE_WORKOUT#2 window any more.'
    vi.mocked(nutritionPlanService.lockMeal).mockRejectedValueOnce(
      Object.assign(new Error(message), { statusCode: 409 })
    )
    const tools = nutritionTools('user-1', 'UTC', { aiRequireToolApproval: true } as any)

    const result = await tools.lock_meal_to_plan.execute!(
      { date: '2026-02-16', window_type: 'PRE_WORKOUT#2', meal: { title: 'Oats', carbs: 60 } },
      {} as any
    )

    expect(result).toEqual({ error: message })
    expect(isWriteRefusal(result)).toBe(true)
  })
})

describe('arguments that hold nothing to save', () => {
  const tools = nutritionTools('user-1', 'UTC', { aiRequireToolApproval: true } as any)
  beforeEach(() => vi.clearAllMocks())

  it.each(['Tofu curry', {}, { title: 'Tofu curry' }, { totals: { kcal: 500 } }, undefined])(
    'refuses the meal %j without asking the athlete',
    async (meal) => {
      const input: any = { date: '2026-02-16', window_type: 'DAILY_BASE:dinner', meal }

      expect(await (tools.lock_meal_to_plan.needsApproval as any)(input)).toBe(false)
      const result = await tools.lock_meal_to_plan.execute!(input, {} as any)

      expect(isWriteRefusal(result)).toBe(true)
      expect(nutritionPlanService.lockMeal).not.toHaveBeenCalled()
    }
  )

  it.each([
    { title: 'Tofu curry', totals: { kcal: '650' } },
    { name: 'Water', calories: 0 }
  ])('saves the meal %j', async (meal) => {
    const input: any = { date: '2026-02-16', window_type: 'DAILY_BASE:dinner', meal }

    expect(await (tools.lock_meal_to_plan.needsApproval as any)(input)).toBe(true)
    await tools.lock_meal_to_plan.execute!(input, {} as any)

    expect(nutritionPlanService.lockMeal).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { name: '' }, { replaced: true }])('refuses the correction %j', async (update) => {
    const result = await tools.patch_nutrition_items.execute!(
      { date: '2026-02-16', meal_type: 'dinner', updates: [{ item_id: 'item-1', ...update }] },
      {} as any
    )

    expect(isWriteRefusal(result)).toBe(true)
    expect(nutritionRepository.getByDate).not.toHaveBeenCalled()
  })
})

describe('log_hydration_intake approval', () => {
  it.each([
    ['SET', true, true],
    ['ADD', true, false],
    ['SET', false, false]
  ])('mode %s with the approval setting %s asks: %s', async (mode, setting, asks) => {
    const tools = nutritionTools('user-123', 'America/Chicago', {
      aiRequireToolApproval: setting
    } as any)
    const input = { date: '2026-03-10', volume_ml: 500, mode }
    const needsApproval = tools.log_hydration_intake.needsApproval as any
    await expect(needsApproval(input, {})).resolves.toBe(asks)
  })
})

describe('log_hydration_intake SET', () => {
  it('marks the total also when it is the first entry of the day (CW-1423)', async () => {
    row = null
    await hydrate(1500, 'SET')

    const saved = JSON.stringify([
      ...vi.mocked(nutritionRepository.create).mock.calls,
      ...vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls
    ])
    expect(saved).toContain('"setsHydrationTotal":true')
  })

  const date = '2026-03-10'
  const aiSettings = { aiRequireToolApproval: false } as any
  const coffee = { id: 'coffee', name: 'Coffee', quantity: '300ml', calories: 5 }
  const eggs = { id: 'eggs', name: 'Eggs', calories: 150 }
  let row: any

  const tools = () => nutritionTools('user-123', 'America/Chicago', aiSettings)
  const run = (tool: any, input: any) => tool.execute(input, {} as any)
  const hydrate = (volume_ml: number, mode: 'ADD' | 'SET') =>
    run(tools().log_hydration_intake, { date, volume_ml, mode, logged_at: '12:00' })
  const logMeal = (meal_type: string, item: any) =>
    run(tools().log_nutrition_meal, {
      date,
      meal_type,
      items: [{ protein: 0, carbs: 0, fat: 0, ...item }]
    })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: null } as any)
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockResolvedValue({ plan: {} } as any)
    row = { id: 'n1' }
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => row)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, _at: Date, data: any) => (row = { ...row, ...data })
    )
  })

  it.each([
    ['after a beverage', { breakfast: [coffee] }],
    ['on a food-only day', { breakfast: [eggs] }],
    ['with a beverage larger than the total', { lunch: [{ ...coffee, quantity: '2000ml' }] }]
  ])('persists exactly the requested total %s', async (_label, meals) => {
    Object.assign(row, meals)

    const result = await hydrate(1000, 'SET')

    expect(row.waterMl).toBe(1000)
    expect(result.total_water_ml).toBe(1000)
    expect(result.message).toContain('1000ml')
  })

  // CDT, UTC-5
  it.each([
    ['2026-03-11T02:00:00Z', '2026-03-11T02:00:00.000Z'],
    ['2026-03-10T21:00:00-05:00', '2026-03-11T02:00:00.000Z'],
    ['2026-03-10T21:00:00', '2026-03-11T02:00:00.000Z'],
    ['2026-03-10 21:00', '2026-03-11T02:00:00.000Z'],
    ['21:00', '2026-03-11T02:00:00.000Z'],
    // Another day than the one it is logged for: only the time counts.
    ['2026-03-12T21:00:00-05:00', '2026-03-11T02:00:00.000Z']
  ])('stores a meal and a drink from %s at that moment', async (logged_at, expected) => {
    await logMeal('dinner', { name: 'Rice', calories: 300, logged_at })
    await run(tools().log_hydration_intake, { date, volume_ml: 300, mode: 'ADD', logged_at })

    expect(row.dinner[0].logged_at).toBe(expected)
    expect(row.snacks[0].logged_at).toBe(expected)
  })

  it('names the logged time and says when it was assumed', async () => {
    const named: any = await logMeal('snacks', {
      name: 'Banana',
      calories: 105,
      logged_at: '09:15'
    })
    expect(named.logged_times).toEqual([
      {
        item_id: row.snacks[0].id,
        name: 'Banana',
        local_time: expect.stringContaining('09:15'),
        assumed: false
      }
    ])
    expect(named).not.toHaveProperty('time_note')

    for (const logged_at of [undefined, 'around noon', 'around 12']) {
      const assumed: any = await logMeal('snacks', { name: 'Banana', calories: 105, logged_at })
      expect(assumed.logged_times[0].assumed).toBe(true)
      expect(assumed.time_note).toContain('assumed')
      expect(new Date(row.snacks.at(-1).logged_at).getTime()).not.toBeNaN()
    }
  })

  it('keeps the moment of "just now" in the hour that the clocks repeat', async () => {
    // The second 01:30 in New York
    const now = '2026-11-01T06:30:00.000Z'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    try {
      const night = nutritionTools('user-123', 'America/New_York', aiSettings)
      await run(night.log_hydration_intake, { date: '2026-11-01', volume_ml: 300, mode: 'ADD' })

      expect(row.snacks[0].logged_at).toBe(now)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses to move an item to something that is not a time', async () => {
    await logMeal('snacks', { name: 'Banana', calories: 105, logged_at: '09:15' })
    const { id, logged_at } = row.snacks[0]
    const move = (time: string) =>
      run(tools().patch_nutrition_items, {
        date,
        meal_type: 'snacks',
        updates: [{ item_id: id, logged_at: time }]
      })

    const refused = await move('around noon')
    expect(isWriteRefusal(refused)).toBe(true)
    expect(refused).toMatchObject({ error: expect.stringContaining('HH:mm') })
    expect(row.snacks[0].logged_at).toBe(logged_at)
    await move('12:00')
    expect(row.snacks[0].logged_at).not.toBe(logged_at)
  })

  it('reads a bare date as no time', async () => {
    await logMeal('dinner', { name: 'Rice', calories: 300, logged_at: date })
    const scheduled = row.dinner[0].logged_at
    await logMeal('dinner', { name: 'Rice', calories: 300 })
    expect(scheduled).toBe(row.dinner[1].logged_at)
  })

  it.each([
    [-250, 'ADD'],
    [0, 'ADD'],
    [-250, 'SET'],
    [Number.NaN, 'SET']
  ] as const)('refuses an amount of %s with %s and keeps the drinks', async (volume, mode) => {
    await hydrate(500, 'ADD')
    const before = structuredClone(row)

    await expect(hydrate(volume, mode)).resolves.toMatchObject({ success: false })
    expect(row).toEqual(before)
  })

  it('keeps day totals that a sync stored without items (CW-1270)', async () => {
    Object.assign(row, { calories: 1800, protein: 90, waterMl: 1500 })

    await logMeal('lunch', { name: 'Toast', calories: 90, protein: 3, water_ml: 0 })
    expect(row).toMatchObject({ calories: 1890, protein: 93 })
    const water = row.waterMl
    expect(water).toBeGreaterThanOrEqual(1500)

    await hydrate(250, 'ADD')
    expect(row.waterMl).toBe(water + 250)

    await run(tools().delete_hydration, { date, volume_ml: 250 })
    expect(row.waterMl).toBe(water)

    await hydrate(1000, 'SET')
    expect(row.waterMl).toBe(1000)

    await run(tools().delete_nutrition_item, { date, meal_type: 'lunch', item_id: row.lunch[0].id })
    expect(row).toMatchObject({ calories: 1800, protein: 90 })
  })

  it('counts only what is logged after SET in later recalculations', async () => {
    row.breakfast = [coffee, eggs]
    await hydrate(1000, 'SET')

    await hydrate(250, 'ADD')
    expect(row.waterMl).toBe(1250)

    await logMeal('breakfast', { name: 'Toast', calories: 90 })
    expect(row.waterMl).toBe(1250)

    await logMeal('lunch', { name: 'Coffee', calories: 5, water_ml: 200 })
    expect(row.waterMl).toBe(1430)

    await logMeal('dinner', { name: 'Rice', calories: 300 })
    expect(row.waterMl).toBe(1830)

    await run(tools().patch_nutrition_items, {
      date,
      meal_type: 'breakfast',
      updates: [{ item_id: 'coffee', calories: 20 }]
    })
    expect(row.waterMl).toBe(1830)
    expect(row.calories).toBe(565)

    await hydrate(900, 'SET')
    expect(row.waterMl).toBe(900)
  })

  it('returns to normal totals once the SET entry is deleted', async () => {
    row.breakfast = [coffee]
    await hydrate(1000, 'SET')

    await run(tools().delete_hydration, { date })

    expect(row.waterMl).toBe(270)
  })

  it('deletes the drink named by its ID, not the first with that volume', async () => {
    const water = (id: string, time: string) => ({
      id,
      name: 'Water',
      entryType: 'HYDRATION',
      water_ml: 250,
      logged_at: `${date}T${time}:00.000Z`
    })
    row.snacks = [water('first', '08:00'), water('second', '14:00')]
    row.waterMl = 500

    const ambiguous = (await run(tools().delete_hydration, { date, volume_ml: 250 })) as any
    expect(ambiguous.message).toContain('(second)')
    expect(row.snacks).toHaveLength(2)

    await run(tools().delete_hydration, { date, item_id: 'second' })
    expect(row.snacks.map((i: any) => i.id)).toEqual(['first'])
    expect(row.waterMl).toBe(250)
  })

  it('notes a deleted imported food, so that the next sync leaves it out', async () => {
    row.snacks = [{ id: 'yz', name: 'Banana', source: 'yazio', calories: 100 }]
    row.calories = 100

    await run(tools().delete_nutrition_item, { date, meal_type: 'snacks', item_id: 'yz' })

    expect(row.rawJson).toMatchObject({ deletedImports: ['yz'] })
  })

  describe('with a sports drink', () => {
    const drink = {
      id: 'sport',
      name: 'Sports drink',
      entryType: 'HYDRATION',
      water_ml: 500,
      calories: 120,
      carbs: 30,
      protein: 0,
      fat: 0
    }
    beforeEach(() =>
      Object.assign(row, {
        lunch: [{ ...eggs, protein: 12, carbs: 0, fat: 10 }],
        snacks: [drink],
        calories: 270,
        carbs: 30,
        protein: 12,
        fat: 10,
        waterMl: 900
      })
    )

    it('keeps the drink and its calories when the water of the day is cleared', async () => {
      row.snacks = [drink, { id: 'w', name: 'Water', entryType: 'HYDRATION', water_ml: 250 }]
      row.waterMl = 1150

      const result = (await run(tools().delete_hydration, { date })) as any

      expect(row.snacks.map((i: any) => i.id)).toEqual(['sport'])
      expect(row).toMatchObject({ calories: 270, carbs: 30, waterMl: 900 })
      expect(result.message).toContain('(sport)')
    })

    it.each([{ item_id: 'sport' }, { volume_ml: 500 }])(
      'takes its calories and carbs along when deleted by %o',
      async (input) => {
        await run(tools().delete_hydration, { date, ...input })
        expect(row).toMatchObject({ snacks: [], calories: 150, carbs: 0, protein: 12, fat: 10 })
        expect(row.waterMl).toBe(400)
      }
    )

    it('keeps the drink when the water total is set', async () => {
      await hydrate(1500, 'SET')
      expect(row.snacks.map((i: any) => i.name)).toEqual(['Sports drink', 'Water'])
      expect(row).toMatchObject({ calories: 270, carbs: 30, waterMl: 1500 })

      await hydrate(1000, 'SET')
      expect(row.snacks.map((i: any) => i.name)).toEqual(['Sports drink', 'Water'])
      expect(row.waterMl).toBe(1000)
    })
  })

  it('leaves unknown calories unknown when plain water is deleted', async () => {
    Object.assign(row, { calories: null, waterMl: 0 })
    await hydrate(500, 'ADD')
    await run(tools().delete_hydration, { date })
    expect(row).toMatchObject({ calories: null, waterMl: 0 })
  })

  it.each([true, undefined])('keeps a meal that the user named: %s', async (meal_stated) => {
    await run(tools().log_nutrition_meal, {
      date,
      meal_type: 'lunch',
      meal_stated,
      items: [{ name: 'Rice', calories: 200, protein: 4, carbs: 50, fat: 1 }]
    })
    expect(row.lunch.at(-1).mealChosen).toBe(meal_stated)
  })

  it('confirms a saved drink when the fueling plan cannot be read', async () => {
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockRejectedValueOnce(new Error('down'))
    await expect(hydrate(500, 'ADD')).resolves.toMatchObject({
      total_water_ml: 500,
      intra_workout: null
    })
  })

  it('deletes nothing for a volume of zero', async () => {
    row.snacks = [
      { id: 'first', name: 'Water', entryType: 'HYDRATION', water_ml: 250 },
      { id: 'second', name: 'Water', entryType: 'HYDRATION', water_ml: 500 }
    ]
    row.waterMl = 750

    await run(tools().delete_hydration, { date, volume_ml: 0 })

    expect(row.snacks).toHaveLength(2)
    expect(row.waterMl).toBe(750)
  })

  it.each([true, false])('asks before it deletes hydration: %s', async (required) => {
    const { delete_hydration } = nutritionTools('user-123', 'UTC', {
      aiRequireToolApproval: required
    } as any)
    expect(await (delete_hydration as any).needsApproval()).toBe(required)
  })

  it('keeps ADD mode, beverage factors and the meal allowance as they were', async () => {
    row.breakfast = [coffee]
    row.lunch = [eggs]
    row.waterMl = 670

    await hydrate(500, 'ADD')

    expect(row.waterMl).toBe(270 + 400 + 500)
  })
})

describe('food database tools with unknown nutrition', () => {
  const unknown = normalizeFoodItem({ name: 'Mystery Bar', barcode: '1' })
  const water = normalizeFoodItem({ name: 'Water', barcode: '2', calories: 0 })
  const oats = normalizeFoodItem({ name: 'Oats', barcode: '3', calories: 380, carbs: 60 })
  const tools = () =>
    nutritionTools('user-123', 'America/Chicago', { aiRequireToolApproval: false } as any)
  const lookup = async (item: any) => {
    vi.mocked(nutritionDatabaseService.lookupFoodBarcode).mockResolvedValue(item)
    return (await tools().lookup_food_barcode.execute!({ barcode: '1' }, {} as any)) as any
  }
  const search = async (items: any[]) => {
    vi.mocked(nutritionDatabaseService.searchFoodDatabase).mockResolvedValue(items)
    return (await tools().search_food_database.execute!(
      { query: 'x', limit: 10 },
      {} as any
    )) as any
  }

  it('does not report an unknown barcode item as zeros', async () => {
    const result = await lookup(unknown)

    expect(result.success).toBe(false)
    expect(result.error).toContain('unknown')
    expect(result.item).toMatchObject({
      name: 'Mystery Bar',
      has_nutrition_data: false,
      nutrients_per_100g: null,
      calculated_portion: null
    })
  })

  it.each([
    ['genuine zero-kcal', water, 0],
    ['known', oats, 380]
  ])('succeeds for a %s barcode item', async (_label, item, calories) => {
    const result = await lookup(item)

    expect(result.success).toBe(true)
    expect(result.item.has_nutrition_data).toBe(true)
    expect(result.item.calculated_portion.calories).toBe(calories)
  })

  it('marks only the unknown items in mixed search results', async () => {
    const result = await search([unknown, water, oats])

    expect(result.success).toBe(true)
    expect(result.items.map((i: any) => i.has_nutrition_data)).toEqual([false, true, true])
    expect(result.items[0].calculated_portion).toBeNull()
    expect(result.items[0].nutrients_per_100g).toBeNull()
    expect(result.items[1].calculated_portion.calories).toBe(0)
    expect(result.items[2].calculated_portion.calories).toBe(380)
  })

  it('does not succeed when every search result is unknown', async () => {
    const result = await search([unknown])

    expect(result.success).toBe(false)
    expect(result.error).toContain('unknown')
  })
})

describe('nutrition chat tool writes (CW-1130)', () => {
  const date = '2026-03-29'
  const tools = () =>
    nutritionTools('user-123', 'Europe/Budapest', { aiRequireToolApproval: false } as any)
  const run = (tool: any, input: any) => tool.execute(input, {} as any)
  const toast = { id: 'toast', name: 'Toast', calories: 90 }
  const water = normalizeFluidFields({
    id: 'water',
    name: 'Water',
    calories: 0,
    amount: 500,
    unit: 'ml',
    water_ml: 500
  })
  let row: any

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: null } as any)
    row = { id: 'n1', updatedAt: new Date(0), snacks: [water] }
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => row)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, at: Date, data: any) => {
        if (at !== row.updatedAt) return Symbol.for('nutrition-conflict') as any
        return (row = { ...row, ...data, updatedAt: new Date(row.updatedAt.getTime() + 1) })
      }
    )
  })

  const patch = (change: any) =>
    run(tools().patch_nutrition_items, {
      date,
      meal_type: 'snacks',
      updates: [{ item_id: 'water', ...change }]
    })

  it('keeps a change made between its read and its write', async () => {
    const stale = row
    row = { ...row, snacks: [water, toast], updatedAt: new Date(5) }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValueOnce(stale)

    await run(tools().log_nutrition_meal, {
      date,
      meal_type: 'snacks',
      items: [{ name: 'Apple', calories: 50, protein: 0, carbs: 12, fat: 0 }]
    })

    expect(row.snacks.map((i: any) => i.name)).toEqual(['Water', 'Toast', 'Apple'])
  })

  it.each([
    [
      'delete',
      (t: any) => run(t.delete_nutrition_item, { date, meal_type: 'snacks', item_id: 'water' })
    ],
    [
      'update',
      (t: any) =>
        run(t.patch_nutrition_items, {
          date,
          meal_type: 'snacks',
          updates: [{ item_id: 'water', calories: 5 }]
        })
    ]
  ])('separates a repeated id instead of a %s', async (_label, act) => {
    row.snacks = [water, { ...toast, id: 'water' }]

    const result: any = await act(tools())

    expect(row.snacks.map((i: any) => i.name)).toEqual(['Water', 'Toast'])
    expect(row.snacks[0]).toEqual(water)
    expect(row.snacks[1].id).not.toBe('water')
    expect(result.message).toContain(row.snacks[1].id)
  })

  it('keeps a water correction to zero', async () => {
    await patch({ water_ml: 0 })
    await patch({ calories: 1 })

    expect(row.snacks[0]).toMatchObject({ water_ml: 0, fluidMl: 0, hydrationContributionMl: 0 })
  })

  it.each(['fitbit', 'yazio'])(
    'keeps a corrected time of a %s item at the next sync',
    async (source) => {
      row.snacks = [{ ...toast, id: 'water', source, logged_at: '2026-03-29T10:00:00.000Z' }]

      await patch({ calories: 95 })
      expect(row.snacks[0]).not.toHaveProperty(`${source}TimeDerived`)
      await patch({ logged_at: '08:00' })
      expect(row.snacks[0][`${source}TimeDerived`]).toBe(false)
    }
  )

  it('matches the planned meals again after food is logged, edited or deleted', async () => {
    const reconcile = vi.mocked(nutritionPlanService.reconcileAfterChange)
    const food = { name: 'Apple', calories: 50, protein: 0, carbs: 12, fat: 0 }
    await run(tools().log_nutrition_meal, { date, meal_type: 'snacks', items: [food] })
    expect(reconcile).toHaveBeenCalledTimes(1)
    await patch({ amount: 250 })
    expect(reconcile).toHaveBeenCalledTimes(2)
    await run(tools().delete_nutrition_item, { date, meal_type: 'snacks', item_id: 'water' })
    expect(reconcile).toHaveBeenCalledTimes(3)
    expect(reconcile).toHaveBeenLastCalledWith(
      'user-123',
      new Date(`${date}T00:00:00Z`),
      'Europe/Budapest'
    )
  })

  it.each([{ amount: 0 }, { amount: -5 }, { quantity: '0 g' }, { quantity: '-50 g' }])(
    'saves nothing for a portion of %j',
    async (portion) => {
      const food = { name: 'Apple', calories: 50, protein: 0, carbs: 12, fat: 0, ...portion }
      expect(await patch(portion)).toHaveProperty('error')
      expect(
        await run(tools().log_nutrition_meal, { date, meal_type: 'snacks', items: [food] })
      ).toHaveProperty('error')
      expect(row.snacks[0]).toEqual(water)
    }
  )

  it('accepts a portion below one', async () => {
    expect(await patch({ quantity: '0.5 l' })).not.toHaveProperty('error')
    expect(await patch({ quantity: '0% fat, 200 g' })).not.toHaveProperty('error')
  })

  it('counts every drink of a session towards its target', async () => {
    const at = (time: string) => `${date}T${time}:00.000Z`
    row.snacks = [
      { ...water, logged_at: at('07:00') },
      { ...water, id: 'w2', logged_at: at('10:10') }
    ]
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockResolvedValue({
      plan: {
        windows: [
          {
            type: 'INTRA_WORKOUT',
            startTime: at('10:00'),
            endTime: at('11:00'),
            targetFluid: 1000
          }
        ]
      }
    } as any)

    const result = await run(tools().log_hydration_intake, {
      date,
      volume_ml: 250,
      mode: 'ADD',
      logged_at: at('10:30')
    })

    expect(JSON.stringify(result)).toContain('"loggedMl":750')
  })

  it('follows a corrected amount', async () => {
    await patch({ amount: 250 })

    expect(row.snacks[0]).toMatchObject({ water_ml: 250, fluidMl: 250 })
  })

  it.each([
    ['2026-03-28T23:30:00.000Z', '2026-03-28T23:30:00.000Z'],
    ['2026-03-29T08:00:00+02:00', '2026-03-29T06:00:00.000Z'],
    // Clocks went forward that night
    ['08:00', '2026-03-29T06:00:00.000Z']
  ])('stores a corrected time %s as %s', async (logged_at, expected) => {
    await patch({ logged_at })

    expect(row.snacks[0].logged_at).toBe(expected)
  })

  it('asks which of several items with the same name to delete (CW-1411)', async () => {
    const { id: _id, ...withoutId } = toast
    row.snacks = [toast, water, { ...withoutId, calories: 200 }]

    const result: any = await run(tools().delete_nutrition_item, {
      date,
      meal_type: 'snacks',
      item_name: 'toast'
    })

    expect(result.success).toBe(false)
    expect(row.snacks).toHaveLength(3)
    expect(row.snacks[2].id).toEqual(expect.any(String))
    expect(result.message).toContain(`(${row.snacks[0].id})`)
    expect(result.message).toContain(`200 kcal (${row.snacks[2].id})`)

    await run(tools().delete_nutrition_item, {
      date,
      meal_type: 'snacks',
      item_id: row.snacks[2].id
    })
    expect(row.snacks).toEqual([toast, water])
  })

  it.each([
    ['delete_hydration', { item_id: '' }],
    ['delete_hydration', { item_id: ' ' }],
    ['delete_nutrition_item', { meal_type: 'snacks', item_id: '' }],
    ['delete_nutrition_item', { meal_type: 'snacks', item_name: '', item_id: '' }]
  ] as const)('%s deletes nothing for an empty selector %j (CW-1437)', async (name, input) => {
    row.snacks = [toast, { ...water, entryType: 'HYDRATION' }]

    const result: any = await run(tools()[name], { date, ...input })

    expect(result.success).toBe(false)
    expect(row.snacks).toHaveLength(2)
  })

  it('uses the selector that is filled in (CW-1437)', async () => {
    row.snacks = [toast, { ...water, entryType: 'HYDRATION' }]

    await run(tools().delete_nutrition_item, {
      date,
      meal_type: 'snacks',
      item_name: 'toast',
      item_id: ''
    })
    expect(row.snacks.map((i: any) => i.id)).toEqual(['water'])

    await run(tools().delete_hydration, { date, item_id: '', volume_ml: 500 })
    expect(row.snacks).toEqual([])
  })

  it('clears the snacks but not water or custom meals (CW-1437)', async () => {
    const drink = { ...water, entryType: 'HYDRATION' }
    const sport = { id: 'gel', name: '[Sport] Gel', calories: 100 }
    row.snacks = [toast, drink, sport, { id: 'nuts', name: '[Evening snack] Nuts', calories: 200 }]
    const clear = () => run(tools().delete_nutrition_item, { date, meal_type: 'snacks' })

    const result: any = await clear()

    expect(row.snacks).toEqual([drink, sport])
    expect(row).toMatchObject({ calories: 100 })
    expect(row.waterMl).toBeGreaterThanOrEqual(500)
    expect(result.message).toContain('[Sport] Gel (gel)')

    expect(await clear()).toMatchObject({ success: false })
    expect(row.snacks).toEqual([drink, sport])
  })

  it.each(['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'water_ml'])(
    'saves no negative %s (CW-1437)',
    async (field) => {
      const item = { name: 'Bar', quantity: '1 bar', calories: 0, protein: 0, carbs: 0, fat: 0 }

      const logged: any = await run(tools().log_nutrition_meal, {
        date,
        meal_type: 'lunch',
        items: [{ ...item, [field]: -50 }]
      })
      const patched: any = await patch({ [field]: -50 })

      expect(logged.error).toContain('negative')
      expect(patched.error).toContain('negative')
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    }
  )

  it('updates nothing when one of the items does not exist (CW-1411)', async () => {
    const result: any = await run(tools().patch_nutrition_items, {
      date,
      meal_type: 'snacks',
      updates: [
        { item_id: 'water', calories: 5 },
        { item_id: 'gone', calories: 5 }
      ]
    })

    expect(result.success).toBe(false)
    expect(result.message).toContain('"gone"')
    expect(row.snacks).toEqual([water])
  })

  it('keeps a corrected time on the day of the log (CW-1411)', async () => {
    await patch({ logged_at: '2026-03-30T08:00:00+02:00' })
    expect(row.snacks[0].logged_at).toBe('2026-03-29T06:00:00.000Z')
  })

  it('deletes items by name without crashing when Yazio product_name entries are present', async () => {
    const yazioEggs = { id: 'y1', product_name: 'Roerei', calories: 220, protein: 16 }
    row = {
      id: 'n1',
      updatedAt: new Date(0),
      lunch: [yazioEggs, toast]
    }

    const removedManual: any = await run(tools().delete_nutrition_item, {
      date,
      meal_type: 'lunch',
      item_name: 'toast'
    })
    expect(removedManual.message).toBe('Removed "toast" from lunch.')
    expect(removedManual.remaining_items).toEqual([yazioEggs])
    expect(row.lunch).toEqual([yazioEggs])

    const missing: any = await run(tools().delete_nutrition_item, {
      date,
      meal_type: 'lunch',
      item_name: 'Oats'
    })
    expect(missing.message).toContain('Roerei')

    const removedYazio: any = await run(tools().delete_nutrition_item, {
      date,
      meal_type: 'lunch',
      item_name: 'roerei'
    })
    expect(removedYazio.message).toBe('Removed "roerei" from lunch.')
    expect(removedYazio.remaining_items).toEqual([])
    expect(row.lunch).toEqual([])
  })
})

describe('foods the athlete excludes', () => {
  const tools = () => nutritionTools('user-123', 'UTC', { aiRequireToolApproval: false } as any)
  const range = { start_date: '2026-03-10', end_date: '2026-03-16' }

  it('tells the model which meals the grocery list leaves out', async () => {
    const grocery = {
      items: [],
      excludedMeals: [{ mealId: 'm1', date: '2026-03-11', title: 'Peanut noodles' }],
      totals: { ingredients: 0, meals: 0 }
    }
    vi.mocked(nutritionPlanService.getGroceryList).mockResolvedValueOnce(grocery)
    await expect(
      (tools().export_grocery_list as any).execute(range, {} as any)
    ).resolves.toMatchObject({ grocery, warning: expect.stringContaining('excludedMeals') })

    vi.mocked(nutritionPlanService.getGroceryList).mockResolvedValueOnce({
      ...grocery,
      excludedMeals: []
    })
    await expect(
      (tools().export_grocery_list as any).execute(range, {} as any)
    ).resolves.not.toHaveProperty('warning')
  })

  it('calculates the fueling plan of a day that has none stored', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    const windows = [{ type: 'PRE_WORKOUT', startTime: '2026-03-10T14:00:00.000Z' }]
    const meals = [{ id: 'meal-1' }]
    vi.mocked(nutritionPlanService.getLivePlan).mockResolvedValue({
      windows,
      dailyTotals: { calories: 2500, carbs: 300, protein: 120, fat: 70 }
    })
    vi.mocked(nutritionPlanService.findPlanForDate).mockResolvedValue({ meals } as any)
    vi.mocked(nutritionPlanService.markSavedMeals).mockReturnValue([
      { ...windows[0], lockedMeal: { title: 'Rice' } }
    ] as any)

    const result: any = await (tools().get_fueling_recommendations as any).execute(
      { date: '2026-03-10' },
      {} as any
    )

    expect(result).toMatchObject({
      status: 'FOUND',
      plan: { windows: [{ type: 'PRE_WORKOUT', lockedMeal: { title: 'Rice' } }] },
      daily_targets: { calories: 2500, carbs: 300, protein: 120, fat: 70 }
    })
    expect(nutritionPlanService.markSavedMeals).toHaveBeenCalledWith(windows, meals)
  })

  it('marks a saved meal in the fueling plan', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      fuelingPlan: { windows: [{ type: 'PRE_WORKOUT', lockedMeal: { title: 'Peanut toast' } }] }
    } as any)
    const result: any = await (tools().get_fueling_recommendations as any).execute(
      { date: '2026-03-10' },
      {} as any
    )
    expect(result.plan.windows[0].lockedMeal.namesExcludedFood).toBe(true)
  })
})

describe('get_nutrition_log with zero macros', () => {
  const summary = async (days: object[]): Promise<any> => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue(
      days.map((day, i) => ({ id: `n${i}`, date: new Date(`2026-03-1${i}`), ...day })) as any
    )
    const tools = nutritionTools('user-123', 'UTC', {} as any)
    return (tools.get_nutrition_log as any).execute({ start_date: '2026-03-10' }, {} as any)
  }
  const known = { calories: 450, protein: 40, carbs: 50, fat: 10 }

  it('counts a known zero', async () => {
    const result = await summary([{ calories: 400, protein: 0, carbs: 100, fat: 0 }, known])
    expect(result.entries[0].macros).toMatchObject({ protein: 0, carbs: 100, fat: 0 })
    expect(result.averages).toEqual({ calories: 425, protein: 20, carbs: 75 })
  })

  it.each([
    ['water alone', { calories: 0, protein: 0, carbs: 0, fat: 0, waterMl: 500 }],
    ['nothing', { calories: null, protein: null, carbs: null, fat: null }]
  ])('leaves out a day with %s', async (_label, day) => {
    const result = await summary([day, known])
    expect(result.entries[0].macros.protein).toBeNull()
    expect(result.averages).toEqual({ calories: 450, protein: 40, carbs: 50 })
  })

  it('does not read a day of calories alone as zero macros', async () => {
    const result = await summary([{ calories: 2000, protein: 0, carbs: 0, fat: 0 }, known])
    expect(result.averages).toEqual({ calories: 1225, protein: 40, carbs: 50 })
  })
})

describe('daily fueling status of a day without stored targets', () => {
  it('reports the targets of the calculated plan', async () => {
    vi.mocked(metabolicService.preloadMetabolicStateWindow as any).mockResolvedValue({})
    vi.mocked(metabolicService.getMetabolicStateForDate).mockResolvedValue({} as any)
    vi.mocked(metabolicService.getDailyTimeline).mockResolvedValue({
      points: [],
      dayWorkouts: [],
      dayNutrition: null,
      liveStatus: {
        percentage: 70,
        state: 1,
        breakdown: { replenishment: { value: 0 }, depletion: [] }
      }
    } as any)
    vi.mocked(nutritionPlanService.getLivePlan).mockResolvedValue({
      dailyTotals: { calories: 2800, carbs: 420.4 }
    })
    const tools = nutritionTools('user-123', 'UTC', { aiRequireToolApproval: false } as any)

    const result = await (tools.get_daily_fueling_status.execute as any)({ date: '2030-05-05' })

    expect(result.nutrition_summary).toEqual({
      calories: { logged: null, target: 2800 },
      carbs: { logged: null, target: 420 }
    })
  })
})

describe('critical fuel periods', () => {
  it('lists the periods that a recovery separates', async () => {
    vi.mocked(metabolicService.preloadMetabolicStateWindow as any).mockResolvedValue({})
    vi.mocked(metabolicService.getMetabolicStateForDate).mockResolvedValue({} as any)
    const levels = { '07:00': 10, '08:00': 12, '12:00': 80, '18:00': 9, '19:00': 8 }
    vi.mocked(metabolicService.getDailyTimeline).mockResolvedValue({
      points: Object.entries(levels).map(([time, level]) => ({ time, level })),
      dayWorkouts: [],
      dayNutrition: { caloriesGoal: 2000, carbsGoal: 200 },
      liveStatus: {
        percentage: 70,
        state: 1,
        breakdown: { replenishment: { value: 0 }, depletion: [] }
      }
    } as any)
    const tools = nutritionTools('user-123', 'UTC', { aiRequireToolApproval: false } as any)

    const result = await (tools.get_daily_fueling_status.execute as any)({ date: '2030-05-05' })

    expect(result.energy_timeline.critical_drop_periods).toBe('07:00 - 08:00, 18:00 - 19:00')
  })
})

describe('approved changes of the nutrition plan and log', () => {
  const tools = nutritionTools('user-1', 'UTC', { aiRequireToolApproval: true } as any) as any
  const refusal = { success: false, error: 'Changed.' }
  beforeEach(() => vi.clearAllMocks())

  it('does not clear food that was added while the meal was being cleared', async () => {
    const oats = { id: 'oats', name: 'Oats', calories: 200 }
    const day = (breakfast: any[]) => ({ id: 'n', updatedAt: new Date(), breakfast }) as any
    vi.mocked(nutritionRepository.getByDate)
      .mockResolvedValueOnce(day([oats]))
      .mockResolvedValueOnce(day([oats, { id: 'banana', name: 'Banana', calories: 100 }]))
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(
      Symbol.for('nutrition-conflict') as any
    )

    const result = await tools.delete_nutrition_item.execute(
      { date: '2026-02-16', meal_type: 'breakfast' },
      { context: { refuseIfChanged: (d: any) => (d.breakfast.length === 1 ? null : refusal) } }
    )

    expect(result).toEqual(refusal)
    expect(isWriteRefusal(result)).toBe(true)
    expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ planned_workout_ids: ['ride-b'] }, { plannedWorkoutIds: ['other'] }, ['ride-b']],
    [{}, { plannedWorkoutIds: ['ride-b'] }, ['ride-b']]
  ])('locks a meal to the session it was chosen for: %j, %j', async (args, context, expected) => {
    await tools.lock_meal_to_plan.execute(
      {
        date: '2026-02-16',
        window_type: 'PRE_WORKOUT#2',
        meal: { title: 'Oats', carbs: 9 },
        ...args
      },
      { context }
    )

    expect(vi.mocked(nutritionPlanService.lockMeal).mock.lastCall![5]).toMatchObject({
      plannedWorkoutIds: expected
    })
  })

  it('reports a refused draft range as nothing saved', async () => {
    ;(nutritionPlanService as any).generateDraftPlan = vi.fn(async () => {
      throw Object.assign(new Error('Start date must not be after end date'), { statusCode: 400 })
    })
    const result = await tools.create_nutrition_plan.execute({
      start_date: '2026-01-10',
      end_date: '2026-01-08'
    })

    expect(result).toEqual({ error: 'Start date must not be after end date' })
    expect(isWriteRefusal(result)).toBe(true)
  })
})

it('signals more meal choices beyond the first five', async () => {
  const tools = nutritionTools('runner', 'America/Denver', {} as any)
  for (const size of [5, 6]) {
    vi.mocked(mealRecommendationService.getRecommendations).mockResolvedValueOnce({
      options: Array(size).fill({ title: 'Rice' })
    } as any)
    expect(
      await tools.get_meal_recommendations.execute!({ date: '2026-12-30' }, {} as any)
    ).toMatchObject({ options: Array(5).fill({ title: 'Rice' }), has_more: size > 5 })
  }
})
