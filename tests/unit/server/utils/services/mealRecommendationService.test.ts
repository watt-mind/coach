import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mapWindowTypeToCatalogType,
  mealRecommendationService
} from '../../../../../server/utils/services/mealRecommendationService'
import { generateStructuredAnalysis } from '../../../../../server/utils/gemini'
import { prisma } from '../../../../../server/utils/db'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    nutritionRecommendation: {
      create: vi.fn(),
      update: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    },
    userNutritionSettings: {
      findUnique: vi.fn()
    },
    mealOptionCatalog: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    getMealTargetContext: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn()
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn()
  }
}))

describe('mealRecommendationService', () => {
  const userId = 'user-123'
  const date = new Date('2026-02-13T12:00:00.000Z')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.nutritionRecommendation.create).mockResolvedValue({ id: 'rec-1' } as any)
    vi.mocked(prisma.nutritionRecommendation.update).mockResolvedValue({ id: 'rec-1' } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ weight: 70 } as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({
      value: 70,
      source: { type: 'profile', label: 'Profile' }
    } as any)
    vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({
      currentTank: { percentage: 80, advice: 'Stable' },
      nextFuelingWindow: null,
      windowProgress: [{ type: 'PRE_WORKOUT', unmetCarbs: 96 }]
    } as any)
  })

  it('returns catalog recommendations even when user nutrition settings are missing', async () => {
    vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([
      {
        id: 'm1',
        title: 'Banana + Gel',
        baseMacros: { carbs: 48, protein: 2, fat: 1, kcal: 210 },
        ingredients: [{ item: 'Banana', quantity: 1, unit: '', isScalable: true }],
        prepMinutes: 2,
        absorptionType: 'FAST',
        constraintTags: []
      },
      {
        id: 'm2',
        title: 'Toast + Honey',
        baseMacros: { carbs: 50, protein: 4, fat: 2, kcal: 240 },
        ingredients: [{ item: 'Toast', quantity: 1, unit: 'slice', isScalable: true }],
        prepMinutes: 4,
        absorptionType: 'BALANCED',
        constraintTags: []
      }
    ] as any)

    const result = await mealRecommendationService.getRecommendations(userId, date, {
      scope: 'MEAL',
      windowType: 'PRE_WORKOUT'
    })

    expect(result.status).toBe('ready')
    expect((result as any).source).toBe('catalog')
    expect(Array.isArray((result as any).recommendations)).toBe(true)
    expect((result as any).recommendations.length).toBeGreaterThanOrEqual(2)
    expect(prisma.userNutritionSettings.findUnique).toHaveBeenCalledWith({
      where: { userId },
      select: {
        dietaryProfile: true,
        foodAllergies: true,
        foodIntolerances: true,
        lifestyleExclusions: true
      }
    })
  })

  it('takes the next window from the day it is planned with', async () => {
    vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([
      {
        id: 'm1',
        title: 'Rice',
        windowType: 'PRE',
        baseMacros: { carbs: 60, protein: 2, fat: 1, kcal: 260 },
        ingredients: [{ item: 'Rice', quantity: 80, unit: 'g', isScalable: true }],
        absorptionType: 'FAST'
      }
    ] as any)
    const window = { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1' }
    vi.mocked(metabolicService.getMealTargetContext).mockImplementation((async (
      _userId: string,
      day: Date
    ) =>
      day.toISOString().startsWith('2026-02-14')
        ? { nextFuelingWindow: null, windowProgress: [{ ...window, requiredCarbs: 60 }] }
        : {
            nextFuelingWindow: { ...window, requiredCarbs: 60, planDate: '2026-02-14' },
            // The ride of this morning has the same key
            windowProgress: [{ ...window, requiredCarbs: 100 }]
          }) as any)

    const result: any = await mealRecommendationService.getRecommendations(userId, date, {
      scope: 'MEAL'
    })

    expect(result).toMatchObject({ date: '2026-02-14', windowKey: 'PRE_WORKOUT#1' })
    expect(result.options[0].totals.carbs).toBe(60)
    expect(prisma.nutritionRecommendation.create).toHaveBeenCalledTimes(1)
    // A later read says which window of which day the meals were made for
    const stored = vi.mocked(prisma.nutritionRecommendation.update).mock.lastCall![0].data
    expect(stored.resultJson).toMatchObject({ date: '2026-02-14', windowKey: 'PRE_WORKOUT#1' })

    // A repeated request finds the same window, so it can reuse this suggestion (CW-1602)
    const saved = vi
      .mocked(prisma.nutritionRecommendation.update)
      .mock.calls.map(([{ data }]) => data.contextJson as any)
      .find((context) => context?.targetWindow)
    const current = await mealRecommendationService.getCurrentTarget(userId, date)
    expect(saved.targetWindow).toMatchObject({ windowKey: 'PRE_WORKOUT#1', requiredCarbs: 60 })
    expect(JSON.parse(JSON.stringify(saved.targetWindow))).toEqual(current.window)
  })

  it('does not tell the model a weight the athlete never set', async () => {
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: null } as any)
    vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue(null)
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({ options: [] } as any)

    await mealRecommendationService.getRecommendations(userId, date, {
      scope: 'MEAL',
      windowType: 'PRE_WORKOUT',
      forceLlm: true
    })

    const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
    expect(prompt).toContain('- Weight: unknown')
    expect(prompt).not.toContain('75kg')
  })

  it('returns explicit error message when upstream context resolution fails', async () => {
    vi.mocked(metabolicService.getMealTargetContext).mockRejectedValue(
      new Error('plannedWorkoutRepository is not defined')
    )

    const result = await mealRecommendationService.getRecommendations(userId, date, {
      scope: 'MEAL',
      windowType: 'PRE_WORKOUT'
    })

    expect(result).toMatchObject({
      status: 'error',
      message: 'plannedWorkoutRepository is not defined'
    })
    expect(prisma.nutritionRecommendation.update).toHaveBeenCalledWith({
      where: { id: 'rec-1' },
      data: { status: 'FAILED' }
    })
  })

  it('uses explicit targetCarbs override and DAILY_BASE catalog mapping', async () => {
    vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue(null)
    vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({
      currentTank: { percentage: 34, advice: 'CRITICAL: Refuel immediately.' },
      nextFuelingWindow: null,
      windowProgress: []
    } as any)
    vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([
      {
        id: 'base-1',
        title: 'Breakfast Bowl',
        baseMacros: { carbs: 62, protein: 18, fat: 9, kcal: 420 },
        ingredients: [{ item: 'Oats', quantity: 80, unit: 'g', isScalable: true }],
        prepMinutes: 8,
        absorptionType: 'BALANCED',
        constraintTags: []
      },
      {
        id: 'base-2',
        title: 'Toast + Jam',
        baseMacros: { carbs: 60, protein: 12, fat: 7, kcal: 390 },
        ingredients: [{ item: 'Toast', quantity: 2, unit: 'slice', isScalable: true }],
        prepMinutes: 6,
        absorptionType: 'FAST',
        constraintTags: []
      }
    ] as any)

    const result = await mealRecommendationService.getRecommendations(userId, date, {
      scope: 'MEAL',
      windowType: 'DAILY_BASE',
      targetCarbs: 62
    })

    expect(prisma.mealOptionCatalog.findMany).toHaveBeenCalledWith({
      where: { windowType: 'BASE' }
    })
    expect(result.status).toBe('ready')
    expect((result as any).source).toBe('catalog')
    expect((result as any).recommendations[0].totals.carbs).toBeGreaterThan(0)
  })

  describe('window bucket mapping', () => {
    it('maps every window identity form onto the same catalog bucket', () => {
      expect(mapWindowTypeToCatalogType('PRE_WORKOUT')).toBe('PRE')
      expect(mapWindowTypeToCatalogType('PRE_WORKOUT#2')).toBe('PRE')
      expect(mapWindowTypeToCatalogType('INTRA_WORKOUT#1.2')).toBe('INTRA')
      expect(mapWindowTypeToCatalogType('DAILY_BASE')).toBe('BASE')
      expect(mapWindowTypeToCatalogType('DAILY_BASE:breakfast')).toBe('BASE')
      expect(mapWindowTypeToCatalogType(undefined)).toBeUndefined()
    })
  })

  describe('selectFromCatalog', () => {
    const template = {
      id: 'tpl-1',
      title: 'Oatmeal',
      windowType: 'PRE',
      absorptionType: 'BALANCED',
      dietaryBuckets: [],
      constraintTags: [],
      baseMacros: { carbs: 60, protein: 8, fat: 5, kcal: 320 },
      ingredients: [
        { item: 'Oats', quantity: 60, unit: 'g', isScalable: true },
        { item: 'Honey', quantity: 6, unit: 'ml', isScalable: true }
      ],
      prepMinutes: 5
    }

    it('never suggests more carbohydrate than the day has left', async () => {
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([template] as any)

      const options = await mealRecommendationService.selectFromCatalog(
        {
          targetContext: {
            windowProgress: [{ type: 'PRE_WORKOUT', unmetCarbs: 120 }],
            dailyCarbStatus: { remaining: 50 }
          },
          constraints: {
            dietaryProfile: [],
            foodAllergies: [],
            foodIntolerances: [],
            lifestyleExclusions: []
          },
          athlete: { weightKg: 70 }
        },
        'MEAL',
        'PRE_WORKOUT',
        { carbs: 120 }
      )

      expect(options.length).toBeGreaterThan(0)
      options.forEach((option: any) => {
        expect(option.totals.carbs).toBeLessThanOrEqual(50)
      })
    })

    it('keeps small ingredient quantities instead of rounding them away', async () => {
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([template] as any)

      const options = await mealRecommendationService.selectFromCatalog(
        {
          targetContext: { windowProgress: [] },
          constraints: {
            dietaryProfile: [],
            foodAllergies: [],
            foodIntolerances: [],
            lifestyleExclusions: []
          },
          athlete: { weightKg: 70 }
        },
        'MEAL',
        'PRE_WORKOUT',
        { carbs: 30 }
      )

      const honey = options[0]?.ingredients.find((i: any) => i.item === 'Honey')
      // At a 0.5 scale factor this used to round to 3; the drift showed up as macros that did not
      // match the listed ingredients.
      expect(honey?.quantity).toBeCloseTo(3, 1)
      expect(honey?.quantity).toBeGreaterThan(0)
    })
  })

  describe('catalog ingredient screening', () => {
    const smoothie = {
      id: 'smoothie',
      title: 'Recovery Smoothie',
      absorptionType: 'RAPID',
      dietaryBuckets: [],
      constraintTags: ['high-protein', 'rapid-recovery'],
      baseMacros: { carbs: 50, protein: 25, fat: 2, kcal: 320 },
      ingredients: [{ item: 'Skim Milk', quantity: 250, unit: 'ml', isScalable: true }],
      prepMinutes: 3
    }
    const toast = {
      ...smoothie,
      id: 'toast',
      title: 'Jam Toast',
      ingredients: [{ item: 'Strawberry Jam', quantity: 30, unit: 'g', isScalable: true }]
    }

    it.each(['foodAllergies', 'foodIntolerances', 'lifestyleExclusions'])(
      'drops templates whose ingredients name one of the %s',
      async (field) => {
        vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([smoothie, toast] as any)

        const options = await mealRecommendationService.selectFromCatalog(
          {
            targetContext: { windowProgress: [] },
            constraints: {
              dietaryProfile: [],
              foodAllergies: [],
              foodIntolerances: [],
              lifestyleExclusions: [],
              [field]: ['MILK']
            },
            athlete: { weightKg: 70 }
          },
          'MEAL',
          'POST_WORKOUT',
          { carbs: 50 }
        )

        expect(options.map((option: any) => option.id)).toEqual(['toast'])
        expect(options[0].totals.carbs).toBe(50)
      }
    )
  })

  describe('catalog fixed ingredients', () => {
    const select = async (wheyMacros?: Record<string, number>) => {
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([
        {
          id: 'smoothie',
          title: 'Smoothie',
          absorptionType: 'RAPID',
          dietaryBuckets: [],
          constraintTags: [],
          baseMacros: { carbs: 50, protein: 26, fat: 2, kcal: 320 },
          ingredients: [
            { item: 'Whey', quantity: 30, unit: 'g', isScalable: false, macros: wheyMacros },
            { item: 'Banana', quantity: 2, unit: 'piece', isScalable: true }
          ],
          prepMinutes: 3
        }
      ] as any)

      const [option] = await mealRecommendationService.selectFromCatalog(
        {
          targetContext: { windowProgress: [] },
          constraints: {
            dietaryProfile: [],
            foodAllergies: [],
            foodIntolerances: [],
            lifestyleExclusions: []
          },
          athlete: { weightKg: 70 }
        },
        'MEAL',
        'POST_WORKOUT',
        { carbs: 26 }
      )
      return option as any
    }

    it('keeps the full macros of a fixed ingredient and scales the rest to the target', async () => {
      const option = await select({ carbs: 2, protein: 24, fat: 2, kcal: 120 })

      // Scale is (26 - 2) / (50 - 2) = 0.5
      expect(option.totals).toEqual({ carbs: 26, protein: 25, fat: 2, kcal: 220 })
      expect(option.ingredients.map((i: any) => i.quantity)).toEqual([30, 1])
    })

    it('scales every ingredient when a fixed one has no macros', async () => {
      const option = await select()

      expect(option.totals).toEqual({ carbs: 26, protein: 14, fat: 1, kcal: 166 })
      expect(option.ingredients.map((i: any) => i.quantity)).toEqual([16, 1])
    })
  })

  describe('generateLlmRecommendation', () => {
    const baseContext = {
      targetContext: {
        windowProgress: [{ type: 'PRE_WORKOUT', unmetCarbs: 60 }],
        currentTank: { percentage: 70, advice: 'ok' },
        dailyCarbStatus: { remaining: 200 }
      },
      constraints: {
        dietaryProfile: [],
        foodAllergies: ['PEANUT'],
        foodIntolerances: [],
        lifestyleExclusions: []
      },
      athlete: { weightKg: 70 }
    }

    it('rejects options containing an allergen and retries once', async () => {
      vi.mocked(generateStructuredAnalysis)
        .mockResolvedValueOnce({
          options: [
            {
              title: 'Peanut Butter Toast',
              items: [{ item: 'Peanut Butter', quantity: 30, unit: 'g', isScalable: true }],
              totals: { carbs: 60, protein: 10, fat: 12, kcal: 400 }
            }
          ]
        } as any)
        .mockResolvedValueOnce({
          options: [
            {
              title: 'Jam Toast',
              items: [{ item: 'Strawberry Jam', quantity: 30, unit: 'g', isScalable: true }],
              totals: { carbs: 60, protein: 6, fat: 2, kcal: 300 }
            }
          ]
        } as any)

      const result: any = await mealRecommendationService.generateLlmRecommendation(
        userId,
        date,
        baseContext,
        'MEAL',
        'PRE_WORKOUT',
        { carbs: 60 }
      )

      expect(generateStructuredAnalysis).toHaveBeenCalledTimes(2)
      expect(result.status).toBe('ready')
      expect(result.options).toHaveLength(1)
      expect(result.options[0].title).toBe('Jam Toast')
    })

    it('drops the same plural allergy value from AI meals and their substitutions', async () => {
      const meal = (title: string, item: string, substitutions: string[] = []) => ({
        title,
        items: [{ item, quantity: 30, unit: 'g', isScalable: true }],
        totals: { carbs: 60, protein: 10, fat: 12, kcal: 400 },
        substitutions
      })
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        options: [
          meal('Satay Noodles', 'Peanut Sauce'),
          meal('Jam Toast', 'Strawberry Jam', ['Peanut butter', 'Honey'])
        ]
      } as any)

      const result: any = await mealRecommendationService.generateLlmRecommendation(
        userId,
        date,
        { ...baseContext, constraints: { ...baseContext.constraints, foodAllergies: ['PEANUTS'] } },
        'MEAL',
        'PRE_WORKOUT',
        { carbs: 60 }
      )

      expect(result.options.map((option: any) => option.title)).toEqual(['Jam Toast'])
      expect(result.options[0].substitutions).toEqual(['Honey'])
    })

    it('rejects options whose carbohydrate misses the target badly', async () => {
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        options: [
          {
            title: 'Tiny Snack',
            items: [{ item: 'Cracker', quantity: 10, unit: 'g', isScalable: true }],
            totals: { carbs: 8, protein: 1, fat: 1, kcal: 45 }
          }
        ]
      } as any)

      const result: any = await mealRecommendationService.generateLlmRecommendation(
        userId,
        date,
        baseContext,
        'MEAL',
        'PRE_WORKOUT',
        { carbs: 60 }
      )

      expect(result.status).toBe('error')
    })
  })

  describe('targets of a window (CW-1420)', () => {
    const contextFor = (window: object, remaining?: number) => ({
      targetContext: {
        windowProgress: [window],
        suggestedIntakeNow: { carbs: 56 },
        dailyCarbStatus: { remaining }
      },
      constraints: {
        dietaryProfile: [],
        foodAllergies: [],
        foodIntolerances: [],
        lifestyleExclusions: []
      },
      athlete: { weightKg: 70 }
    })
    const ride = {
      type: 'INTRA_WORKOUT',
      startTime: '2026-02-13T09:00:00Z',
      endTime: '2026-02-13T13:00:00Z',
      unmetCarbs: 240
    }
    const gels = {
      id: 'gels',
      title: 'Gels and drink',
      absorptionType: 'RAPID',
      dietaryBuckets: [],
      constraintTags: [],
      baseMacros: { carbs: 60, protein: 0, fat: 0, kcal: 240 },
      ingredients: [{ item: 'Drink mix', quantity: 60, unit: 'g', isScalable: true }],
      prepMinutes: 1
    }
    const answer = (...carbs: number[]) =>
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        options: carbs.map((grams) => ({
          title: `Meal ${grams}`,
          items: [{ item: 'Rice', quantity: 100, unit: 'g', isScalable: true }],
          totals: { carbs: grams, protein: 0, fat: 0, kcal: grams * 4 }
        }))
      } as any)
    const ask = (context: any, windowType: string, carbs?: number): Promise<any> =>
      mealRecommendationService.generateLlmRecommendation(
        userId,
        date,
        context,
        'MEAL',
        windowType,
        { carbs }
      )

    beforeEach(() => {
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([gels] as any)
    })

    it.each([0, undefined])(
      'suggests no food for a window of zero (requested: %s)',
      async (carbs) => {
        const context = contextFor({ ...ride, unmetCarbs: 0 }, 200)

        expect(
          await mealRecommendationService.selectFromCatalog(context, 'MEAL', 'INTRA_WORKOUT', {
            carbs
          })
        ).toEqual([])
        expect(await ask(context, 'INTRA_WORKOUT', carbs)).toMatchObject({
          status: 'ready',
          recommendations: []
        })
        expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      }
    )

    it('counts food eaten shortly before a window', async () => {
      const window = { ...ride, unmetCarbs: 240, requiredCarbs: 120 }
      const [option]: any[] = await mealRecommendationService.selectFromCatalog(
        contextFor(window, 500),
        'MEAL',
        'INTRA_WORKOUT'
      )

      expect(option.totals.carbs).toBe(120)
    })

    it('sizes a request for a partly eaten window by what is open', async () => {
      const window = (key: number, openCarbs: number) => ({
        type: 'INTRA_WORKOUT',
        windowKey: `INTRA_WORKOUT#${key}`,
        startTime: ride.startTime,
        endTime: '2026-02-13T10:00:00Z',
        targetCarbs: 60,
        openCarbs,
        planMealId: null
      })
      vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({
        windowProgress: [window(1, 30), window(2, 60)]
      } as any)
      const recommend = async (targetCarbs: number): Promise<number> => {
        const result: any = await mealRecommendationService.getRecommendations(userId, date, {
          scope: 'MEAL',
          windowType: 'INTRA_WORKOUT#1',
          targetCarbs
        })
        expect(result.options[0].totals.carbs).toBe(result.targetCarbs)
        return result.targetCarbs
      }

      expect(await recommend(60)).toBe(30)
      // One meal for both windows that start together
      expect(await recommend(120)).toBe(90)
    })

    it('asks the model about an eaten window only on request, and about the open part else', async () => {
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([])
      const request = async (openCarbs: number, options: object = {}): Promise<any> => {
        const window = { type: 'DAILY_BASE', windowKey: 'DAILY_BASE:lunch', targetFat: 20 }
        vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({
          windowProgress: [{ ...window, targetCarbs: 80, openCarbs, planMealId: null }]
        } as any)
        return mealRecommendationService.getRecommendations(userId, date, {
          scope: 'MEAL',
          windowType: 'DAILY_BASE:lunch',
          targetCarbs: 80,
          targetProtein: 30,
          targetKcal: 640,
          ...options
        })
      }

      for (const open of [0, 4]) {
        expect(await request(open)).toMatchObject({ status: 'ready', options: [] })
      }
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      const savedContext = () =>
        vi
          .mocked(prisma.nutritionRecommendation.update)
          .mock.calls.map(([{ data }]) => data.contextJson as any)
          .findLast(Boolean)
      expect(savedContext().skippedCatalog).toBe(false)
      await request(0, { forceLlm: true })
      expect(savedContext().skippedCatalog).toBe(true)
      expect(generateStructuredAnalysis).toHaveBeenCalled()

      // Where the catalog has nothing either, the answer of the model holds for any request
      await request(20, { forceLlm: true })
      expect(savedContext().skippedCatalog).toBe(false)

      await request(20)
      const prompt = vi.mocked(generateStructuredAnalysis).mock.lastCall![0]
      expect(prompt).toContain('Carbs for this window: 20g')
      expect(prompt).toContain('Protein for this window: 8g')
      expect(prompt).toContain('Fat for this window: 5g')
      expect(prompt).toContain('Calories for this window: 160 kcal')
    })

    it('takes the next window of a type, not one that is over', async () => {
      const preWorkout = (key: number, startsInHours: number, requiredCarbs: number) => ({
        type: 'PRE_WORKOUT',
        windowKey: `PRE_WORKOUT#${key}`,
        plannedWorkoutIds: [`ride-${key}`],
        startTime: new Date(Date.now() + startsInHours * 3_600_000).toISOString(),
        endTime: new Date(Date.now() + (startsInHours + 1) * 3_600_000).toISOString(),
        requiredCarbs
      })
      vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({
        nextFuelingWindow: null,
        windowProgress: [preWorkout(1, -9, 30), preWorkout(2, 1, 80)]
      } as any)
      const recommend = (windowType: string): Promise<any> =>
        mealRecommendationService.getRecommendations(userId, date, { scope: 'MEAL', windowType })

      const next = await recommend('PRE_WORKOUT')
      expect(next.windowKey).toBe('PRE_WORKOUT#2')
      expect(next.plannedWorkoutIds).toEqual(['ride-2'])
      expect(next.options[0].totals.carbs).toBe(80)

      const named = await recommend('PRE_WORKOUT#1')
      expect(named.windowKey).toBe('PRE_WORKOUT#1')
      expect(named.options[0].totals.carbs).toBe(30)
    })

    it('serves a four hour ride as hourly portions', async () => {
      const options: any[] = await mealRecommendationService.selectFromCatalog(
        contextFor(ride, 500),
        'MEAL',
        'INTRA_WORKOUT'
      )

      expect(options[0]).toMatchObject({
        totals: { carbs: 240, kcal: 960 },
        portions: 4,
        portionCarbs: 60,
        splitRequired: false,
        postWorkoutDebtCarbs: 0
      })
      expect(options[0].ingredients[0].quantity).toBe(240)
    })

    it('asks the model for the portions and accepts the whole ride', async () => {
      answer(240)
      const result = await ask(contextFor(ride, 500), 'INTRA_WORKOUT')

      expect(result.options[0]).toMatchObject({ portions: 4, portionCarbs: 60 })
      expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain('4 equal portions')
    })

    it('caps a single meal, and accepts a meal at the cap', async () => {
      answer(140)
      const result = await ask(contextFor({ type: 'PRE_WORKOUT' }, 500), 'PRE_WORKOUT', 180)

      expect(result.options).toHaveLength(1)
      expect(result.options[0].portions).toBeUndefined()
    })

    it('drops options that are more than 20% off or more than the day has left', async () => {
      answer(80, 100, 105, 121)
      const titles = async (remaining: number) =>
        (await ask(contextFor({ type: 'PRE_WORKOUT' }, remaining), 'PRE_WORKOUT', 100)).options.map(
          (option: any) => option.title
        )

      expect(await titles(500)).toEqual(['Meal 80', 'Meal 100', 'Meal 105'])
      expect(await titles(100)).toEqual(['Meal 80', 'Meal 100'])
    })

    it('says when the model found nothing that fits', async () => {
      answer(10)
      expect(await ask(contextFor({ type: 'PRE_WORKOUT' }, 500), 'PRE_WORKOUT', 100)).toMatchObject(
        {
          status: 'error',
          reason: 'NO_MATCH'
        }
      )
    })
  })

  describe('a named window that the day does not have', () => {
    beforeEach(() => {
      vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({
        nextFuelingWindow: { type: 'DAILY_BASE', windowKey: 'DAILY_BASE:lunch', unmetCarbs: 80 },
        windowProgress: [{ type: 'DAILY_BASE', windowKey: 'DAILY_BASE:lunch', unmetCarbs: 80 }]
      } as any)
      vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([])
    })

    it('is reported with the windows there are, not replaced', async () => {
      const result: any = await mealRecommendationService.getRecommendations(userId, date, {
        scope: 'MEAL',
        windowType: 'PRE_WORKOUT#2'
      })

      expect(result).toMatchObject({
        status: 'error',
        availableWindows: [expect.objectContaining({ windowKey: 'DAILY_BASE:lunch' })]
      })
      expect(result.windowKey).toBeUndefined()
      expect(prisma.mealOptionCatalog.findMany).not.toHaveBeenCalled()
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
    })

    it('keeps its own type when the caller brings the targets', async () => {
      await mealRecommendationService.getRecommendations(userId, date, {
        scope: 'MEAL',
        windowType: 'PRE_WORKOUT#2',
        targetCarbs: 60
      })

      expect(prisma.mealOptionCatalog.findMany).toHaveBeenCalledWith({
        where: { windowType: 'PRE' }
      })
    })
  })

  describe('limits and targets of a suggestion', () => {
    const ask = (window: object, remaining: number, carbs: number, target: number) => {
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        options: [
          {
            title: 'Rice bowl',
            items: [{ item: 'Rice', quantity: 100, unit: 'g', isScalable: true }],
            totals: { carbs, protein: 30, fat: 10, kcal: 600 }
          }
        ]
      } as any)
      return mealRecommendationService.generateLlmRecommendation(
        userId,
        date,
        {
          targetContext: { windowProgress: [window], dailyCarbStatus: { remaining } },
          constraints: {
            dietaryProfile: [],
            foodAllergies: [],
            foodIntolerances: [],
            lifestyleExclusions: []
          },
          athlete: { weightKg: 45 }
        },
        'MEAL',
        'POST_WORKOUT',
        { carbs: target }
      ) as Promise<any>
    }
    const window = { type: 'POST_WORKOUT', targetProtein: 30, targetFat: 20, targetKcal: 600 }

    it('keeps the most for one sitting inside the tolerance', async () => {
      expect((await ask(window, 200, 108, 90)).status).toBe('error')
      expect((await ask(window, 200, 90, 90)).status).toBe('ready')
    })

    it('suggests no carbohydrate when the day has none left', async () => {
      expect((await ask(window, 0, 5, 0)).status).toBe('error')
      expect((await ask(window, 0, 0, 0)).status).toBe('ready')
      // Eggs or meat with vegetables
      expect((await ask(window, 0, 3, 0)).status).toBe('ready')
    })

    it('asks for the protein, fat and energy of the window', async () => {
      await ask(window, 200, 60, 60)

      const prompt = vi.mocked(generateStructuredAnalysis).mock.lastCall![0]
      expect(prompt).toContain('Target Protein for this window: 30g')
      expect(prompt).toContain('Target Fat for this window: 20g')
      expect(prompt).toContain('Target Calories for this window: 600 kcal')
    })
  })
})

describe('choosing from the seeded catalog', () => {
  const template = (title: string, windowType: string, fields: any = {}) => ({
    id: title,
    title,
    windowType,
    dietaryBuckets: ['VEGAN'],
    constraintTags: [],
    baseMacros: { carbs: 60, protein: 0, fat: 0, kcal: 240 },
    ingredients: [{ item: 'Drink Powder', quantity: 65, unit: 'g', isScalable: true }],
    ...fields
  })
  // As a catalog seeded earlier holds them: two gels as 50 g
  const gels = template('Gels', 'INTRA', {
    baseMacros: { carbs: 50, protein: 0, fat: 0, kcal: 200 },
    ingredients: [
      { item: 'Energy Gel', quantity: 2, unit: 'piece', isScalable: true },
      { item: 'Water', quantity: 500, unit: 'ml', isScalable: true }
    ]
  })
  const pick = (windowType: string, templates: any[], overrides: any, profile: string[] = []) =>
    mealRecommendationService.selectFromCatalog(
      {
        constraints: {
          dietaryProfile: profile,
          foodAllergies: [],
          foodIntolerances: [],
          lifestyleExclusions: []
        },
        athlete: { weightKg: 75 }
      },
      'MEAL',
      windowType,
      overrides,
      templates
    )

  it('offers vegan recipes to a vegetarian', async () => {
    const options = await pick('INTRA_WORKOUT', [gels], { carbs: 60 }, ['VEGETARIAN'])
    expect(options).toHaveLength(1)
  })

  it('counts whole gels of 30 g, and states what they hold', async () => {
    const [option]: any[] = await pick('INTRA_WORKOUT', [gels], { carbs: 360, durationHours: 6 })
    expect(option.ingredients.map((i: any) => i.quantity)).toEqual([12, 3600])
    expect(option.totals).toMatchObject({ carbs: 360, kcal: 1440 })
    expect(option.portionCarbs).toBe(60)
  })

  it.each([
    [50, []],
    [55, []],
    [70, [2]]
  ])('keeps whole gels within a target of %s g', async (carbs, expected) => {
    const options: any[] = await pick('INTRA_WORKOUT', [gels], { carbs, durationHours: 1 })
    expect(options.map((option) => option.ingredients[0].quantity)).toEqual(expected)
  })

  it.each([
    ['PRE_WORKOUT', 'PRE'],
    ['INTRA_WORKOUT', 'INTRA']
  ])('leaves solid food out of a %s window under the rescue strategy', async (type, bucket) => {
    const solid = template('Bread', bucket)
    const gentle = template('Drink', bucket, { constraintTags: ['low-fiber', 'liquid-only'] })

    const options = await pick(type, [solid, gentle], {
      carbs: 60,
      strategy: 'LOW_FIBER_LIQUID'
    })

    expect(options.map((option: any) => option.title)).toEqual(['Drink'])
  })
})
