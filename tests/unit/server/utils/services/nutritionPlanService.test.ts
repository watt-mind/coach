import { findServerMessage } from '../../../../../shared/server-messages'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionPlanService } from '../../../../../server/utils/services/nutritionPlanService'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'
import { getUserTimezone } from '../../../../../server/utils/date'
import { dailyBaseWindowKey } from '../../../../../shared/window-keys'
import { slugifySlot } from '../../../../../server/utils/nutrition-domain/day-plan'
import { buildDayFuelingPlan } from '../../../../../server/utils/nutrition-domain'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import { mealRecommendationService } from '../../../../../server/utils/services/mealRecommendationService'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn((writes: Promise<unknown>[]) => Promise.all(writes)),
    nutritionPlan: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn()
    },
    nutritionPlanMeal: {
      upsert: vi.fn(),
      createMany: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn()
    },
    nutrition: {
      findUnique: vi.fn(),
      update: vi.fn()
    },
    userNutritionSettings: {
      findUnique: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    },
    // CW-83: calculateFuelingPlanForDate/calculateFuelingPlansForRange query these two directly.
    workout: {
      findMany: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    // Queried by remediationService.getActiveFuelingOverride (real module, not mocked below).
    athleteJourneyEvent: {
      findMany: vi.fn()
    },
    mealOptionCatalog: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../server/utils/date')>()
  return {
    // CW-83 tests exercise the real metabolicService, which needs the real date helpers
    // (formatDateUTC, buildZonedDateTimeFromUtcDate, ...) to bucket days correctly - only
    // getUserTimezone itself stays mockable, as it always has been in this file.
    ...actual,
    getUserTimezone: vi.fn()
  }
})

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByDate: vi.fn(),
    getForUser: vi.fn(),
    upsert: vi.fn()
  }
}))

// The barrel is left real (pure functions, no side-effecting imports) except buildDayFuelingPlan,
// which is wrapped in a spy that still calls through to the real implementation. This lets the
// CW-83 tests below assert exactly how many times the day builder - and therefore the dominant
// fuel-state determination it computes internally - runs, while every other test in this file
// keeps exercising the real fueling-plan math untouched.
vi.mock('../../../../../server/utils/nutrition-domain', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../server/utils/nutrition-domain')>()
  return {
    ...actual,
    buildDayFuelingPlan: vi.fn((...args: Parameters<typeof actual.buildDayFuelingPlan>) =>
      actual.buildDayFuelingPlan(...args)
    )
  }
})

vi.mock('../../../../../server/utils/services/metabolicService', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../server/utils/services/metabolicService')>()
  return {
    metabolicService: {
      ...actual.metabolicService,
      getNutritionDay: vi.fn(),
      getMealTargetContext: vi.fn()
    }
  }
})

describe('nutritionPlanService', () => {
  afterEach(() => vi.useRealTimers())
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([])
    vi.mocked(getUserTimezone).mockResolvedValue('America/Chicago')
  })

  describe('getPlanForRange', () => {
    it('merges meals from overlapping plans and keeps newest per date+windowType', async () => {
      const olderMeal = {
        id: 'meal-old',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: 'DAILY_BASE:breakfast',
        scheduledAt: new Date('2026-02-15T07:00:00.000Z'),
        updatedAt: new Date('2026-02-15T08:00:00.000Z'),
        mealJson: { title: 'Old Breakfast' }
      }
      const newerMeal = {
        id: 'meal-new',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: 'DAILY_BASE:breakfast',
        scheduledAt: new Date('2026-02-15T07:00:00.000Z'),
        updatedAt: new Date('2026-02-15T09:00:00.000Z'),
        mealJson: { title: 'New Breakfast' }
      }
      const secondMeal = {
        id: 'meal-lunch',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: 'DAILY_BASE:lunch',
        scheduledAt: new Date('2026-02-15T12:00:00.000Z'),
        updatedAt: new Date('2026-02-15T09:30:00.000Z'),
        mealJson: { title: 'Lunch' }
      }

      vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([
        {
          id: 'plan-primary',
          updatedAt: new Date('2026-02-15T10:00:00.000Z'),
          meals: [newerMeal]
        },
        {
          id: 'plan-older',
          updatedAt: new Date('2026-02-14T10:00:00.000Z'),
          meals: [olderMeal, secondMeal]
        }
      ] as any)

      const result = await nutritionPlanService.getPlanForRange(
        'user-1',
        new Date('2026-02-09T00:00:00.000Z'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(prisma.nutritionPlan.findMany).toHaveBeenCalled()
      expect(result?.id).toBe('plan-primary')
      expect(result?.meals).toHaveLength(2)
      expect(result?.meals.find((m: any) => m.windowType === 'DAILY_BASE:breakfast')?.id).toBe(
        'meal-new'
      )
      expect(result?.meals.find((m: any) => m.windowType === 'DAILY_BASE:lunch')?.id).toBe(
        'meal-lunch'
      )
    })
  })

  describe('getGroceryList', () => {
    // Distinct windowTypes: getPlanForRange keeps one meal per date+windowType.
    const mealWith = (ingredients: any[], id = 'meal-1', windowType = 'DAILY_BASE:breakfast') => ({
      id,
      windowType,
      date: new Date('2026-02-15T00:00:00.000Z'),
      status: 'PLANNED',
      mealJson: { title: 'Porridge', ingredients }
    })

    function mockPlan(meals: any[]) {
      vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([
        { id: 'plan-1', updatedAt: new Date('2026-02-15T10:00:00.000Z'), meals }
      ] as any)
    }

    it.each<[number, number, string | undefined, number]>([
      [25, 75, undefined, 100],
      [0, 0, undefined, 100],
      [25, 75, 'SKIPPED', 75],
      [25, 75, 'REPLACED', 75]
    ])(
      'aggregates persisted splits (%s:%s, excluded %s) exactly once',
      async (first, second, status, expected) => {
        vi.mocked(getUserTimezone).mockResolvedValue('UTC')
        vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
        vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)
        const rows: any[] = []
        vi.mocked(prisma.nutritionPlanMeal.upsert).mockImplementation((async (args: any) => {
          const row = JSON.parse(JSON.stringify({ id: `meal-${rows.length}`, ...args.create }))
          row.date = new Date(row.date)
          rows.push(row)
          return row
        }) as any)
        const ingredients = [{ item: 'Oats', quantity: 100, unit: 'g' }]
        const totals = { carbs: 61, protein: 13, kcal: 389, fat: 7 }
        await nutritionPlanService.lockMeal(
          'user-1',
          '2026-02-15',
          'PRE_WORKOUT',
          {
            title: 'Porridge',
            ingredients,
            totals
          },
          undefined,
          {
            windowAssignments: [
              { windowType: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1', targetCarbs: first },
              { windowType: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#2', targetCarbs: second }
            ]
          }
        )
        expect(rows).toHaveLength(2)
        expect(rows.map((row) => row.mealJson.ingredients)).toEqual([ingredients, ingredients])
        expect(rows.map((row) => row.mealJson.allocation.ratio)).toEqual(
          first ? [0.25, 0.75] : [0.5, 0.5]
        )
        for (const [macro, total] of Object.entries(totals)) {
          expect(rows.reduce((sum, row) => sum + row.mealJson.totals[macro], 0)).toBe(total)
        }
        if (status) rows[0].status = status
        mockPlan(rows)
        const result = await nutritionPlanService.getGroceryList(
          'user-1',
          new Date('2026-02-15'),
          new Date('2026-02-15T23:59:59.999Z')
        )
        expect(result.items[0]?.quantity).toBe(expected)
        expect(result.totals).toEqual({ ingredients: 1, meals: status ? 1 : 2 })
        expect(result.items[0]?.sourceMeals).toEqual(
          Array.from({ length: status ? 1 : 2 }, () => ({ date: '2026-02-15', title: 'Porridge' }))
        )
        expect(rows.map((row) => row.mealJson.ingredients)).toEqual([ingredients, ingredients])
      }
    )

    it('keeps a quantity written as words beside the sum of the numbers', async () => {
      mockPlan([
        mealWith([{ item: 'Eggs', quantity: 3, unit: 'eggs' }]),
        mealWith([{ item: 'Eggs', quantity: 'two', unit: 'eggs' }], 'meal-2', 'DAILY_BASE:lunch')
      ])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items[0]).toMatchObject({ quantity: 3, writtenQuantities: ['two'] })
    })

    it('counts a written quantity of a split recipe once', async () => {
      const part = (id: string, windowType: string) => {
        const meal = mealWith([{ item: 'Salt', quantity: 'a pinch' }], id, windowType)
        Object.assign(meal.mealJson, { allocation: { ratio: 0.5, splitAcrossWindows: true } })
        return meal
      }
      mockPlan([part('meal-1', 'DAILY_BASE:breakfast'), part('meal-2', 'DAILY_BASE:lunch')])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items[0]?.writtenQuantities).toEqual(['a pinch'])
    })

    it.each([
      ['on every line that names it', 2, '2026-02-15T06:00:00.000Z', '2026-02-15'],
      ['once when a part is eaten the evening before', 1, '2026-02-14T23:00:00.000Z', '2026-02-14']
    ])('counts a written quantity of a split recipe %s', async (_, lines, firstAt, firstDay) => {
      const ingredients = Array.from({ length: lines }, () => ({
        item: 'Salt',
        quantity: 'a pinch'
      }))
      const part = (id: string, windowType: string, scheduledAt: string) => {
        const meal = mealWith(ingredients, id, windowType)
        Object.assign(meal.mealJson, { allocation: { ratio: 0.5, splitAcrossWindows: true } })
        return { ...meal, scheduledAt: new Date(scheduledAt) }
      }
      vi.mocked(getUserTimezone).mockResolvedValue('UTC')
      mockPlan([
        part('meal-1', 'PRE_WORKOUT', firstAt),
        part('meal-2', 'POST_WORKOUT', '2026-02-15T09:00:00.000Z')
      ])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-14'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items[0]?.sourceMeals[0].date).toBe(firstDay)
      expect(result.items[0]?.writtenQuantities).toHaveLength(lines)
    })

    it('keeps independently locked identical selections at full quantity', async () => {
      vi.mocked(getUserTimezone).mockResolvedValue('UTC')
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)
      const rows: any[] = []
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockImplementation((async (args: any) => {
        const row = { id: `meal-${rows.length}`, ...args.create }
        rows.push(row)
        return row
      }) as any)
      for (const windowKey of ['PRE_WORKOUT#1', 'PRE_WORKOUT#2']) {
        await nutritionPlanService.lockMeal(
          'user-1',
          '2026-02-15',
          'PRE_WORKOUT',
          {
            title: 'Porridge',
            ingredients: [{ item: 'Oats', quantity: 100, unit: 'g' }],
            totals: { carbs: 60 }
          },
          undefined,
          { windowKey }
        )
      }
      mockPlan(rows)
      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15'),
        new Date('2026-02-15T23:59:59.999Z')
      )
      expect(result.items[0]?.quantity).toBe(200)
      expect(result.totals.meals).toBe(2)
    })

    it.each([undefined, null, NaN, Infinity, -1, 2, '0.5', 0, 0.25])(
      'handles persisted allocation ratio %s without poisoning quantities',
      async (ratio) => {
        const row = mealWith([{ item: ' Oats ', quantity: '100', unit: 'g' }])
        Object.assign(row.mealJson, { allocation: { ratio } })
        mockPlan([row])
        const result = await nutritionPlanService.getGroceryList(
          'user-1',
          new Date('2026-02-15'),
          new Date('2026-02-15T23:59:59.999Z')
        )
        expect(result.items[0]?.quantity).toBe(ratio === 0 ? 0 : ratio === 0.25 ? 25 : 100)
      }
    )

    it('leaves out meals that name a food excluded since, and says which', async () => {
      vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValueOnce({
        foodAllergies: ['PEANUTS']
      } as any)
      mockPlan([
        mealWith([{ item: 'Peanut butter', quantity: 25, unit: 'g' }], 'meal-1'),
        mealWith([{ item: 'Oats', quantity: 40, unit: 'g' }], 'meal-2', 'DAILY_BASE:lunch')
      ])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15T00:00:00.000Z'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items.map((item: any) => item.ingredient)).toEqual(['Oats'])
      expect(result.excludedMeals).toEqual([
        { mealId: 'meal-1', date: '2026-02-15', title: 'Porridge' }
      ])
      expect(result.totals).toEqual({ ingredients: 1, meals: 1 })
    })

    it('sums quantities of the same ingredient and unit', async () => {
      mockPlan([
        mealWith([{ item: 'Oats', quantity: 80, unit: 'g' }], 'meal-1', 'DAILY_BASE:breakfast'),
        mealWith([{ item: 'Oats', quantity: 40, unit: 'g' }], 'meal-2', 'DAILY_BASE:lunch')
      ])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15T00:00:00.000Z'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items).toHaveLength(1)
      expect(result.items[0]?.quantity).toBe(120)
    })

    it('does not let a non-numeric quantity poison the aggregated total', async () => {
      // mealJson is AI-generated, so 'two' is a quantity that really arrives. Number('two') is NaN,
      // and one NaN made every later += for that ingredient NaN too.
      mockPlan([
        mealWith([{ item: 'Oats', quantity: 80, unit: 'g' }], 'meal-1', 'DAILY_BASE:breakfast'),
        mealWith([{ item: 'Oats', quantity: 'two', unit: 'g' }], 'meal-2', 'DAILY_BASE:lunch'),
        mealWith([{ item: 'Oats', quantity: 40, unit: 'g' }], 'meal-3', 'DAILY_BASE:dinner')
      ])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15T00:00:00.000Z'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items[0]?.quantity).toBe(120)
      expect(Number.isNaN(result.items[0]?.quantity)).toBe(false)
    })

    it('treats a leading non-numeric quantity as zero rather than NaN', async () => {
      mockPlan([mealWith([{ item: 'Salt', quantity: 'a pinch', unit: '' }])])

      const result = await nutritionPlanService.getGroceryList(
        'user-1',
        new Date('2026-02-15T00:00:00.000Z'),
        new Date('2026-02-15T23:59:59.999Z')
      )

      expect(result.items[0]?.quantity).toBe(0)
    })
  })

  describe('lockMeal', () => {
    const storedDay = (dateKey: string) => {
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue({
        fuelingPlan: {
          windows: [
            { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1', startTime: `${dateKey}T12:00:00Z` }
          ]
        }
      } as any)
      vi.spyOn(nutritionPlanService, 'getLivePlan').mockResolvedValue(null)
    }
    const lockSecondSession = (dateKey: string) =>
      nutritionPlanService.lockMeal('user-1', dateKey, 'PRE_WORKOUT#2', {
        title: 'Porridge',
        totals: { carbs: 60 }
      })

    it('refuses a window that the day no longer has', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-02-15T08:00:00Z'))
      storedDay('2026-02-16')

      const error = await lockSecondSession('2026-02-16').catch((reason) => reason)
      expect(error).toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('no PRE_WORKOUT#2 window')
      })
      // The web app shows it in the athlete's language.
      expect(findServerMessage(error.message)?.code).toBe('meal_window_gone')
      expect(prisma.nutritionPlanMeal.upsert).not.toHaveBeenCalled()
      vi.mocked(nutritionPlanService.getLivePlan).mockRestore()
    })

    it('still records a meal for a window of a past day', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-02-20T08:00:00Z'))
      storedDay('2026-02-16')
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({ id: 'meal-1' } as any)

      await lockSecondSession('2026-02-16')

      expect(prisma.nutritionPlanMeal.upsert).toHaveBeenCalled()
      vi.mocked(nutritionPlanService.getLivePlan).mockRestore()
    })

    it('uses exact YYYY-MM-DD key and slot-specific DAILY_BASE window type', async () => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1'
      } as any)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({
        id: 'plan-meal-1',
        planId: 'plan-1',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: 'DAILY_BASE:breakfast',
        scheduledAt: new Date('2026-02-15T00:00:00.000Z')
      } as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)

      await nutritionPlanService.lockMeal(
        'user-1',
        '2026-02-15',
        'DAILY_BASE',
        { title: 'Breakfast Bowl', totals: { carbs: 80, protein: 35 } },
        'Breakfast'
      )

      expect(prisma.nutritionPlan.findFirst).toHaveBeenNthCalledWith(2, {
        where: {
          userId: 'user-1',
          startDate: { lte: new Date('2026-02-15T00:00:00.000Z') },
          endDate: { gte: new Date('2026-02-15T00:00:00.000Z') }
        },
        include: {
          meals: {
            where: { date: new Date('2026-02-15T00:00:00.000Z') },
            orderBy: { scheduledAt: 'asc' }
          }
        }
      })

      expect(prisma.nutritionPlanMeal.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            planId_date_windowType: {
              planId: 'plan-1',
              date: new Date('2026-02-15T00:00:00.000Z'),
              windowType: 'DAILY_BASE:breakfast'
            }
          },
          create: expect.objectContaining({
            date: new Date('2026-02-15T00:00:00.000Z'),
            windowType: 'DAILY_BASE:breakfast',
            scheduledAt: new Date('2026-02-15T00:00:00.000Z')
          })
        })
      )
    })

    it('throws for invalid date input', async () => {
      await expect(
        nutritionPlanService.lockMeal(
          'user-1',
          'not-a-date',
          'DAILY_BASE',
          { title: 'Invalid', totals: {} },
          'Breakfast'
        )
      ).rejects.toThrow('Invalid date for lockMeal')
    })

    it('normalizes flat meal fields into totals and uses name as title', async () => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1'
      } as any)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({
        id: 'plan-meal-1',
        planId: 'plan-1',
        date: new Date('2026-02-14T00:00:00.000Z'),
        windowType: 'PRE_WORKOUT',
        scheduledAt: new Date('2026-02-14T00:00:00.000Z')
      } as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)

      await nutritionPlanService.lockMeal('user-1', '2026-02-14', 'PRE_WORKOUT', {
        carbs: 70,
        name: 'Toast Crusher (2 Slices Toast with Honey/Jam)',
        fat: 2,
        calories: 320,
        protein: 5
      })

      expect(prisma.nutritionPlanMeal.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            mealJson: expect.objectContaining({
              title: 'Toast Crusher (2 Slices Toast with Honey/Jam)',
              totals: {
                carbs: 70,
                protein: 5,
                kcal: 320,
                fat: 2
              }
            })
          })
        })
      )
    })

    it('writes lockedMeal into fueling plan windows without scope errors', async () => {
      const persistedMeal = {
        id: 'plan-meal-1',
        planId: 'plan-1',
        date: new Date('2026-02-14T00:00:00.000Z'),
        windowType: 'PRE_WORKOUT',
        scheduledAt: new Date('2026-02-14T00:00:00.000Z'),
        mealJson: { title: 'Banana + Gel', totals: { carbs: 45 } }
      }
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue(persistedMeal as any)
      vi.mocked(prisma.nutritionPlan.findFirst)
        .mockResolvedValueOnce({ id: 'plan-1' } as any)
        .mockResolvedValue({ id: 'plan-1', meals: [persistedMeal] } as any)

      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue({
        id: 'nutrition-1',
        fuelingPlan: {
          windows: [{ type: 'PRE_WORKOUT', label: 'Before workout', isLocked: false }]
        }
      } as any)

      await nutritionPlanService.lockMeal('user-1', '2026-02-14', 'PRE_WORKOUT', {
        title: 'Banana + Gel',
        totals: { carbs: 45 }
      })

      expect(prisma.nutrition.update).toHaveBeenCalledWith({
        where: { id: 'nutrition-1' },
        data: {
          fuelingPlan: {
            windows: [
              {
                type: 'PRE_WORKOUT',
                label: 'Before workout',
                isLocked: true,
                lockedMealId: 'plan-meal-1',
                lockedMeal: { title: 'Banana + Gel', totals: { carbs: 45 } }
              }
            ]
          }
        }
      })
    })
  })

  describe('meal session identity', () => {
    const windowFor = (id: string, startTime: string) => ({
      type: 'PRE_WORKOUT',
      windowKey: 'PRE_WORKOUT#1',
      plannedWorkoutIds: [id],
      startTime,
      endTime: startTime
    })
    const savedForA = {
      windowType: 'PRE_WORKOUT#1',
      scheduledAt: new Date('2026-02-15T06:00:00.000Z'),
      targetJson: { plannedWorkoutIds: ['a'] }
    }

    it('does not hand a meal to the session that took over its ordinal', () => {
      const windowB = windowFor('b', '2026-02-15T06:00:00.000Z')

      expect(nutritionPlanService.matchPlanMealToWindow(savedForA, windowB)).toBe(false)
      expect(metabolicService.matchPlanMealToWindow(savedForA, windowB, 'UTC')).toBe(false)
    })

    it('keeps a meal with its session when the time changes', () => {
      expect(
        nutritionPlanService.matchPlanMealToWindow(
          savedForA,
          windowFor('a', '2026-02-15T08:00:00.000Z')
        )
      ).toBe(true)
    })

    it('gives a legacy meal to the only window of its type, whatever its time', () => {
      const legacy = {
        windowType: 'PRE_WORKOUT#1',
        scheduledAt: new Date('2026-02-15T06:00:00.000Z')
      }
      const window = windowFor('b', '2026-02-15T07:00:00.000Z')
      const post = { ...window, type: 'POST_WORKOUT', windowKey: 'POST_WORKOUT#1' }
      const second = { ...window, windowKey: 'PRE_WORKOUT#2' }

      for (const [dayWindows, expected] of [
        [[window, post], true],
        [[window, second], false]
      ] as const) {
        const day = [...dayWindows]
        expect(nutritionPlanService.matchPlanMealToWindow(legacy, window, day)).toBe(expected)
        expect(metabolicService.matchPlanMealToWindow(legacy, window, 'UTC', day)).toBe(expected)
      }
      // A meal with a known session never moves to another one.
      expect(nutritionPlanService.matchPlanMealToWindow(savedForA, window, [window])).toBe(false)
    })

    it('matches a legacy meal without session ids only at its scheduled time', () => {
      for (const windowType of ['PRE_WORKOUT', 'PRE_WORKOUT#1']) {
        const legacy = { windowType, scheduledAt: new Date('2026-02-15T06:00:00.000Z') }

        expect(
          nutritionPlanService.matchPlanMealToWindow(
            legacy,
            windowFor('a', '2026-02-15T06:00:00.000Z')
          )
        ).toBe(true)
        expect(
          nutritionPlanService.matchPlanMealToWindow(
            legacy,
            windowFor('b', '2026-02-15T16:00:00.000Z')
          )
        ).toBe(false)
      }
    })

    it('stores the session ids when locking against a bare window type', async () => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue({
        id: 'nutrition-1',
        fuelingPlan: { windows: [windowFor('a', '2026-02-15T06:00:00.000Z')] }
      } as any)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({ id: 'meal-1' } as any)

      await nutritionPlanService.lockMeal('user-1', '2026-02-15', 'PRE_WORKOUT', {
        title: 'Oats',
        totals: { carbs: 60 }
      })

      const args = vi.mocked(prisma.nutritionPlanMeal.upsert).mock.calls[0]![0] as any
      expect(args.create.targetJson.plannedWorkoutIds).toEqual(['a'])
      expect(args.update.targetJson.plannedWorkoutIds).toEqual(['a'])
    })

    it('leaves a meal saved for a removed session alone when the draft is regenerated', async () => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1',
        startDate: new Date('2026-02-09T00:00:00.000Z'),
        updatedAt: new Date(1),
        meals: [{ ...savedForA, id: 'meal-a', date: new Date('2026-02-15T00:00:00.000Z') }]
      } as any)
      vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 70 } as any)
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([])
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
      const rangeSpy = vi
        .spyOn(metabolicService, 'calculateFuelingPlansForRange')
        .mockResolvedValueOnce(
          new Map([
            [
              '2026-02-15',
              {
                success: true,
                skipped: false,
                plan: { windows: [windowFor('b', '2026-02-15T16:00:00.000Z')] }
              }
            ]
          ])
        )

      try {
        const day = new Date('2026-02-15T00:00:00.000Z')
        await nutritionPlanService.generateDraftPlan('user-1', day, day)

        expect(prisma.nutritionPlanMeal.update).not.toHaveBeenCalled()
        expect(prisma.nutritionPlanMeal.createMany).not.toHaveBeenCalled()
      } finally {
        rangeSpy.mockRestore()
      }
    })

    it('keeps a meal locked while the catalog was being read', async () => {
      // Only windows that are still ahead get a meal.
      vi.useFakeTimers({ now: new Date('2026-02-15T00:00:00.000Z'), toFake: ['Date'] })
      // Rows keyed like the unique (planId, date, windowType) constraint.
      const rows = new Map<string, any>()
      const keyOf = (row: any) => `${row.planId}|${row.date.toISOString()}|${row.windowType}`
      vi.mocked(prisma.nutritionPlanMeal.createMany).mockImplementation((async (args: any) => {
        for (const row of args.data) {
          if (!rows.has(keyOf(row))) rows.set(keyOf(row), row)
          else if (!args.skipDuplicates) throw new Error('Unique constraint failed')
        }
      }) as any)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockImplementation((async (args: any) => {
        const key = keyOf(args.create)
        rows.set(key, rows.has(key) ? { ...rows.get(key), ...args.update } : args.create)
      }) as any)
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1',
        startDate: new Date('2026-02-09T00:00:00.000Z'),
        updatedAt: new Date(1),
        meals: []
      } as any)
      vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 70 } as any)
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([])
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
      vi.mocked(metabolicService.getMealTargetContext).mockResolvedValue({} as any)
      const rangeSpy = vi
        .spyOn(metabolicService, 'calculateFuelingPlansForRange')
        .mockResolvedValueOnce(
          new Map([
            [
              '2026-02-15',
              {
                success: true,
                skipped: false,
                plan: {
                  windows: [
                    windowFor('a', '2026-02-15T08:00:00.000Z'),
                    { type: 'POST_WORKOUT', startTime: '2026-02-15T12:00:00.000Z' }
                  ]
                }
              }
            ]
          ])
        )

      const day = new Date('2026-02-15T00:00:00.000Z')
      const lockedKey = keyOf({
        planId: 'plan-1',
        date: day,
        windowType: nutritionPlanService.resolveWindowKey(
          windowFor('a', '2026-02-15T08:00:00.000Z')
        )
      })
      const locked = {
        mealJson: { title: 'Chosen by hand' },
        status: 'DONE',
        actualNutritionItemId: 'item-1'
      }
      const catalog = vi
        .spyOn(mealRecommendationService, 'selectFromCatalog')
        .mockImplementation(async () => {
          if (!rows.has(lockedKey)) rows.set(lockedKey, locked)
          return [{ id: 'template-1', title: 'Catalog', totals: {} }] as any
        })

      try {
        await nutritionPlanService.generateDraftPlan('user-1', day, day)
      } finally {
        catalog.mockRestore()
        rangeSpy.mockRestore()
      }

      expect(rows.get(lockedKey)).toEqual(locked)
      expect([...rows.values()].map((row) => row.mealJson.title)).toEqual([
        'Chosen by hand',
        'Catalog'
      ])
    })

    it('keeps naming the planned session after it is completed', () => {
      const [context] = metabolicService.resolveDayWorkoutContexts(
        [{ id: 'done', plannedWorkoutId: 'a', date: new Date('2026-02-15T06:00:00.000Z') }],
        [],
        'UTC'
      )

      expect(context.plannedWorkoutId).toBe('a')
    })
  })

  describe('window keys', () => {
    it('prefers an explicit window key over the bare type', () => {
      expect(
        nutritionPlanService.resolveWindowKey({ type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#2' })
      ).toBe('PRE_WORKOUT#2')
    })

    it('falls back to a slot-specific key for baseline windows', () => {
      expect(
        nutritionPlanService.resolveWindowKey({ type: 'DAILY_BASE', slotName: 'Breakfast' })
      ).toBe('DAILY_BASE:breakfast')
    })

    it('derives a legacy window key the same way the plan generator does', () => {
      // This slugifier and the generator's disagreed on trailing punctuation, so a meal locked
      // against a slot named 'Lunch!' stopped matching the window it belonged to.
      expect(nutritionPlanService.toDailyBaseWindowKey('Lunch!')).toBe(
        `DAILY_BASE:${slugifySlot('Lunch!')}`
      )
      expect(nutritionPlanService.toDailyBaseWindowKey('Post ride ')).toBe(
        `DAILY_BASE:${slugifySlot('Post ride ')}`
      )
      expect(nutritionPlanService.toDailyBaseWindowKey('☕️')).toBe(
        `DAILY_BASE:${slugifySlot('☕️')}`
      )
    })

    it('matches a meal to its own window and not to a sibling of the same type', () => {
      const first = { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1' }
      const second = { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#2' }
      const meal = { windowType: 'PRE_WORKOUT#2' }

      expect(nutritionPlanService.matchPlanMealToWindow(meal, second)).toBe(true)
      expect(nutritionPlanService.matchPlanMealToWindow(meal, first)).toBe(false)
    })

    it('binds a legacy bare-type meal to the first window of that type only', () => {
      const legacyMeal = { windowType: 'PRE_WORKOUT' }

      expect(
        nutritionPlanService.matchPlanMealToWindow(legacyMeal, {
          type: 'PRE_WORKOUT',
          windowKey: 'PRE_WORKOUT#1'
        })
      ).toBe(true)
      expect(
        nutritionPlanService.matchPlanMealToWindow(legacyMeal, {
          type: 'PRE_WORKOUT',
          windowKey: 'PRE_WORKOUT#2'
        })
      ).toBe(false)
    })

    it('persists two same-type windows as two separate plan meals', async () => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockImplementation((async (args: any) => ({
        id: `meal-${args.where.planId_date_windowType.windowType}`,
        planId: 'plan-1',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: args.where.planId_date_windowType.windowType,
        scheduledAt: new Date('2026-02-15T00:00:00.000Z')
      })) as any)

      await nutritionPlanService.lockMeal(
        'user-1',
        '2026-02-15',
        'PRE_WORKOUT',
        { title: 'Morning Oats', totals: { carbs: 60 } },
        undefined,
        { windowKey: 'PRE_WORKOUT#1' }
      )
      await nutritionPlanService.lockMeal(
        'user-1',
        '2026-02-15',
        'PRE_WORKOUT',
        { title: 'Evening Rice Cakes', totals: { carbs: 45 } },
        undefined,
        { windowKey: 'PRE_WORKOUT#2' }
      )

      const persistedWindowTypes = vi
        .mocked(prisma.nutritionPlanMeal.upsert)
        .mock.calls.map((call: any) => call[0].where.planId_date_windowType.windowType)

      // Before stable keys both locks collapsed onto a single PRE_WORKOUT row.
      expect(persistedWindowTypes).toEqual(['PRE_WORKOUT#1', 'PRE_WORKOUT#2'])
    })

    it('still writes a bare type when no window key is supplied', async () => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({
        id: 'plan-meal-1',
        planId: 'plan-1',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: 'POST_WORKOUT',
        scheduledAt: new Date('2026-02-15T00:00:00.000Z')
      } as any)

      await nutritionPlanService.lockMeal('user-1', '2026-02-15', 'POST_WORKOUT', {
        title: 'Recovery Shake',
        totals: { carbs: 50 }
      })

      expect(prisma.nutritionPlanMeal.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            planId_date_windowType: expect.objectContaining({ windowType: 'POST_WORKOUT' })
          })
        })
      )
    })
  })

  describe('reconciliation matching', () => {
    it('gives food eaten in a session to the meal of the session, unless a meal was chosen', () => {
      const windows = [
        {
          type: 'DAILY_BASE',
          windowKey: 'DAILY_BASE:breakfast',
          slotName: 'Breakfast',
          startTime: '2026-02-15T08:00:00.000Z',
          endTime: '2026-02-15T09:00:00.000Z'
        },
        {
          type: 'INTRA_WORKOUT',
          windowKey: 'INTRA_WORKOUT',
          startTime: '2026-02-15T10:00:00.000Z',
          endTime: '2026-02-15T11:00:00.000Z'
        }
      ]
      const item = {
        id: 'gel',
        name: 'Gel',
        mealType: 'breakfast',
        carbs: 40,
        at: new Date('2026-02-15T10:30:00.000Z')
      }
      const takenBy = (logged: any) =>
        windows
          .filter((window) =>
            nutritionPlanService.matchLoggedItemToPlanMeal(
              { windowType: window.windowKey },
              windows,
              [logged],
              new Set()
            )
          )
          .map((window) => window.type)

      expect(takenBy(item)).toEqual(['INTRA_WORKOUT'])
      expect(takenBy({ ...item, mealChosen: true })).toEqual(['DAILY_BASE'])
    })

    const snackWindow = {
      type: 'DAILY_BASE',
      windowKey: 'DAILY_BASE:snack',
      slotName: 'Snack',
      startTime: '2026-02-15T14:00:00.000Z',
      endTime: '2026-02-15T16:00:00.000Z'
    }

    it('matches an item logged under the plural snacks array to a snack slot', () => {
      // Logged items carry the Nutrition record's plural array name; slot slugs are singular.
      // The raw includes() check never matched, so snack plan meals stayed PLANNED forever.
      const planMeal = { windowType: 'DAILY_BASE:snack' }
      const item = {
        id: 'log-1',
        mealType: 'snacks',
        name: 'Apple',
        at: new Date('2026-02-15T15:00:00.000Z')
      }

      expect(
        nutritionPlanService.matchLoggedItemToPlanMeal(planMeal, [snackWindow], [item], new Set())
      ).toBe(item)
    })

    describe('a slot named in the words of the athlete', () => {
      const slot = (slotName: string, windowKey: string) => ({
        type: 'DAILY_BASE',
        windowKey,
        slotName,
        startTime: '2026-02-15T07:00:00.000Z',
        endTime: '2026-02-15T08:00:00.000Z'
      })
      const early = slot('Early fuel', 'DAILY_BASE:early-fuel')
      const oats = (at: string) => ({
        id: 'oats',
        mealType: 'breakfast',
        name: 'Oats',
        at: new Date(at)
      })
      const match = (windows: any[], at = '2026-02-15T07:15:00.000Z') =>
        nutritionPlanService.matchLoggedItemToPlanMeal(
          { windowType: 'DAILY_BASE:early-fuel' },
          windows,
          [oats(at)],
          new Set()
        )

      it('takes the meal logged in its hour', () => {
        expect(match([early])).toMatchObject({ id: 'oats' })
        expect(match([early], '2026-02-15T12:00:00.000Z')).toBeNull()
      })

      it('leaves the meal to a slot of that hour that carries its name', () => {
        expect(match([early, slot('Breakfast', 'DAILY_BASE:breakfast')])).toBeNull()
      })
    })

    it('gives a lunch logged in the evening to the lunch slot, not the slot of that hour', () => {
      const slot = (slotName: string, from: string, to: string) => ({
        type: 'DAILY_BASE',
        windowKey: `DAILY_BASE:${slotName.toLowerCase()}`,
        slotName,
        startTime: `2026-03-02T${from}:00Z`,
        endTime: `2026-03-02T${to}:00Z`
      })
      const windows = [slot('Lunch', '12:00', '13:00'), slot('Vacsi', '19:00', '21:00')]
      const item = {
        id: 'i1',
        name: 'Rice',
        mealType: 'lunch',
        calories: 500,
        at: new Date('2026-03-02T20:00:00Z')
      }

      const taken = windows.filter((window) =>
        nutritionPlanService.matchLoggedItemToPlanMeal(
          { windowType: window.windowKey },
          windows,
          [item],
          new Set()
        )
      )

      expect(taken.map((window) => window.slotName)).toEqual(['Lunch'])
    })

    it('gives a meal logged when the next slot starts to that slot only', () => {
      const slot = (slotName: string, from: string, to: string) => ({
        type: 'DAILY_BASE',
        windowKey: `DAILY_BASE:${slotName.toLowerCase()}`,
        slotName,
        startTime: `2026-02-15T${from}:00.000Z`,
        endTime: `2026-02-15T${to}:00.000Z`
      })
      const windows = [slot('Délutáni', '17:00', '18:00'), slot('Vacsi', '18:00', '19:00')]
      const dinner = {
        id: 'dinner',
        mealType: 'dinner',
        name: 'Pasta',
        at: new Date('2026-02-15T18:00:00.000Z')
      }
      const match = (window: any) =>
        nutritionPlanService.matchLoggedItemToPlanMeal(
          { windowType: window.windowKey },
          windows,
          [dinner],
          new Set()
        )

      expect(match(windows[0])).toBeNull()
      expect(match(windows[1])).toMatchObject({ id: 'dinner' })
    })

    it.each([
      ['17:45', 'dinner', 'Pasta', 'Vacsora'],
      ['18:10', 'dinner', 'Pasta', 'Vacsora'],
      ['18:10', 'snacks', '[kisétkezés] Alma', 'Kisétkezés'],
      ['18:25', 'snacks', 'Apple', 'Snack'],
      ['18:25', 'dinner', 'Pasta', 'Vacsora']
    ])('gives what is logged at %s as %s (%s) to %s alone', (at, mealType, name, expected) => {
      const slot = (slotName: string, from: string, to: string) => ({
        type: 'DAILY_BASE',
        windowKey: dailyBaseWindowKey(slotName),
        slotName,
        startTime: `2026-02-15T${from}:00.000Z`,
        endTime: `2026-02-15T${to}:00.000Z`
      })
      const windows = [
        slot('Kisétkezés', '17:30', '18:30'),
        slot('Vacsora', '18:00', '19:00'),
        slot('Snack', '18:20', '18:40')
      ]
      const item = { id: 'item', mealType, name, at: new Date(`2026-02-15T${at}:00.000Z`) }
      const taken = windows.filter((window) =>
        nutritionPlanService.matchLoggedItemToPlanMeal(
          { windowType: window.windowKey },
          windows,
          [item],
          new Set()
        )
      )
      expect(taken.map((window) => window.slotName)).toEqual([expected])
    })

    it('gives a dinner to Dinner while the snack after it is open', () => {
      const slot = (slotName: string, from: string, to: string) => ({
        type: 'DAILY_BASE',
        windowKey: dailyBaseWindowKey(slotName),
        slotName,
        startTime: `2026-02-15T${from}:00.000Z`,
        endTime: `2026-02-15T${to}:00.000Z`
      })
      const windows = [
        slot('Dinner', '18:00', '19:00'),
        slot('After dinner snack', '18:30', '19:30')
      ]
      const pasta = {
        id: 'pasta',
        mealType: 'dinner',
        name: 'Pasta',
        at: new Date('2026-02-15T18:40:00.000Z')
      }
      const taken = windows.filter((window) =>
        nutritionPlanService.matchLoggedItemToPlanMeal(
          { windowType: window.windowKey },
          windows,
          [pasta],
          new Set()
        )
      )
      expect(taken.map((window) => window.slotName)).toEqual(['Dinner'])
    })

    it('still rejects items outside the window or of an unrelated meal type', () => {
      const planMeal = { windowType: 'DAILY_BASE:snack' }
      const outsideWindow = {
        id: 'log-2',
        mealType: 'snacks',
        name: 'Apple',
        at: new Date('2026-02-15T18:00:00.000Z')
      }
      const wrongMealType = {
        id: 'log-3',
        mealType: 'dinner',
        name: 'Steak',
        at: new Date('2026-02-15T15:00:00.000Z')
      }

      expect(
        nutritionPlanService.matchLoggedItemToPlanMeal(
          planMeal,
          [snackWindow],
          [outsideWindow, wrongMealType],
          new Set()
        )
      ).toBeNull()
    })
  })

  describe('lockMeal target and schedule handling', () => {
    beforeEach(() => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ id: 'plan-1' } as any)
      vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue(null)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({
        id: 'plan-meal-1',
        planId: 'plan-1',
        date: new Date('2026-02-15T00:00:00.000Z'),
        windowType: 'PRE_WORKOUT',
        scheduledAt: new Date('2026-02-15T00:00:00.000Z')
      } as any)
    })

    it('keeps the stored window target when a re-lock carries no explicit targets', async () => {
      // The replace action re-locks without targets; writing the meal's own totals as the
      // target made every target-vs-planned comparison self-referential.
      await nutritionPlanService.lockMeal('user-1', '2026-02-15', 'PRE_WORKOUT', {
        title: 'Rice Cakes',
        totals: { carbs: 50 }
      })

      const upsertArgs = vi.mocked(prisma.nutritionPlanMeal.upsert).mock.calls[0]?.[0] as any
      expect(upsertArgs.update.targetJson).toBeUndefined()
      expect(upsertArgs.create.targetJson).toEqual({ carbs: 50, protein: 0, kcal: 0 })
    })

    it('writes the explicit window target when the assignment carries one', async () => {
      await nutritionPlanService.lockMeal(
        'user-1',
        '2026-02-15',
        'PRE_WORKOUT',
        { title: 'Rice Cakes', totals: { carbs: 50 } },
        undefined,
        {
          windowAssignments: [
            {
              windowType: 'PRE_WORKOUT',
              windowKey: 'PRE_WORKOUT#1',
              targetCarbs: 90,
              targetProtein: 20,
              targetKcal: 450
            }
          ]
        }
      )

      const upsertArgs = vi.mocked(prisma.nutritionPlanMeal.upsert).mock.calls[0]?.[0] as any
      expect(upsertArgs.update.targetJson).toEqual({ carbs: 90, protein: 20, kcal: 450 })
    })

    it('schedules a locked meal at its window start time instead of midnight', async () => {
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue({
        id: 'nutrition-1',
        fuelingPlan: {
          windows: [
            {
              type: 'PRE_WORKOUT',
              windowKey: 'PRE_WORKOUT#1',
              startTime: '2026-02-15T09:30:00.000Z'
            }
          ]
        }
      } as any)

      await nutritionPlanService.lockMeal(
        'user-1',
        '2026-02-15',
        'PRE_WORKOUT',
        { title: 'Morning Oats', totals: { carbs: 60 } },
        undefined,
        { windowKey: 'PRE_WORKOUT#1' }
      )

      const upsertArgs = vi.mocked(prisma.nutritionPlanMeal.upsert).mock.calls[0]?.[0] as any
      expect(upsertArgs.create.scheduledAt).toEqual(new Date('2026-02-15T09:30:00.000Z'))
      expect(upsertArgs.update.scheduledAt).toEqual(new Date('2026-02-15T09:30:00.000Z'))
    })
  })

  describe('a meal saved under the former key of its slot', () => {
    const date = new Date('2026-02-09T00:00:00.000Z')
    const window = {
      type: 'DAILY_BASE',
      windowKey: 'DAILY_BASE:朝食',
      slotName: '朝食',
      startTime: '2026-02-09T07:00:00.000Z',
      endTime: '2026-02-09T08:00:00.000Z'
    }
    beforeEach(() => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1',
        startDate: date,
        updatedAt: new Date(1),
        meals: [
          {
            id: 'oats',
            date,
            windowType: 'DAILY_BASE:slot',
            scheduledAt: new Date(window.startTime),
            mealJson: { totals: {} }
          }
        ]
      } as any)
      vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([])
    })
    const expectRenamed = () =>
      expect(prisma.nutritionPlanMeal.update).toHaveBeenCalledWith({
        where: { id: 'oats' },
        data: { windowType: 'DAILY_BASE:朝食' }
      })

    it('stays the only one when the draft is generated again', async () => {
      vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 75 } as any)
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([])
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
      const rangeSpy = vi
        .spyOn(metabolicService, 'calculateFuelingPlansForRange')
        .mockResolvedValueOnce(
          new Map([['2026-02-09', { success: true, skipped: false, plan: { windows: [window] } }]])
        )

      try {
        await nutritionPlanService.generateDraftPlan('user-1', date, date)

        expectRenamed()
        expect(prisma.nutritionPlanMeal.createMany).not.toHaveBeenCalled()
      } finally {
        rangeSpy.mockRestore()
      }
    })

    it('is replaced by one that the athlete locks', async () => {
      vi.mocked(prisma.nutrition.findUnique).mockResolvedValue({
        id: 'nutrition-1',
        fuelingPlan: { windows: [window] }
      } as any)
      vi.mocked(prisma.nutritionPlanMeal.upsert).mockResolvedValue({ id: 'oats' } as any)

      await nutritionPlanService.lockMeal(
        'user-1',
        '2026-02-09',
        'DAILY_BASE',
        { title: 'Rice', totals: {} },
        '朝食'
      )

      expectRenamed()
    })
  })

  describe('generateDraftPlan', () => {
    it('persists the full plan week even when a sub-range is generated', async () => {
      // A caller-supplied endDate used to truncate the plan row, orphaning locked meals on the
      // cut-off days, and the regenerated summary wiped the untouched days' entries.
      const weekStart = new Date('2026-02-09T00:00:00.000Z')
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1',
        startDate: weekStart,
        updatedAt: new Date(1),
        summaryJson: {
          days: [{ date: '2026-02-12', fuelingPlan: { windows: [] }, targets: {} }]
        },
        meals: []
      } as any)
      vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue(null as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue(null as any)
      vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 75 } as any)
      vi.mocked(prisma.mealOptionCatalog.findMany).mockResolvedValue([])
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
      const rangeSpy = vi
        .spyOn(metabolicService, 'calculateFuelingPlansForRange')
        .mockResolvedValueOnce(
          new Map([
            ['2026-02-09', { success: true, skipped: false, plan: { windows: [] } }],
            ['2026-02-10', { success: true, skipped: false, plan: { windows: [] } }],
            ['2026-02-11', { success: true, skipped: false, plan: { windows: [] } }]
          ])
        )

      try {
        await nutritionPlanService.generateDraftPlan(
          'user-1',
          new Date('2026-02-09T00:00:00.000Z'),
          new Date('2026-02-11T23:59:59.999Z')
        )
      } finally {
        rangeSpy.mockRestore()
      }

      const updateArgs = vi.mocked(prisma.nutritionPlan.update).mock.calls[0]?.[0] as any
      expect(updateArgs.data.endDate).toEqual(new Date('2026-02-15T23:59:59.999Z'))

      const summaryDates = updateArgs.data.summaryJson.days.map((day: any) => day.date)
      expect(summaryDates).toEqual(['2026-02-09', '2026-02-10', '2026-02-11', '2026-02-12'])
    })

    it('produces identical meal selections, targets, and summaries while batching catalog reads and inserts', async () => {
      // Only windows that are still ahead get a meal.
      vi.useFakeTimers({ now: new Date('2026-02-09T00:00:00.000Z'), toFake: ['Date'] })
      const start = new Date('2026-02-09T00:00:00.000Z')
      const end = new Date('2026-02-11T23:59:59.999Z')
      const catalog = [
        {
          id: 'tpl-base-1',
          windowType: 'BASE',
          title: 'Oatmeal Bowl',
          baseMacros: { carbs: 60, protein: 20, fat: 10, kcal: 410 },
          ingredients: [{ item: 'Oats', quantity: 80, unit: 'g', isScalable: true }],
          constraintTags: [],
          dietaryBuckets: [],
          absorptionType: 'BALANCED',
          prepMinutes: 10
        },
        {
          id: 'tpl-base-2',
          windowType: 'BASE',
          title: 'Rice & Chicken',
          baseMacros: { carbs: 70, protein: 35, fat: 8, kcal: 492 },
          ingredients: [{ item: 'Rice', quantity: 100, unit: 'g', isScalable: true }],
          constraintTags: [],
          dietaryBuckets: [],
          absorptionType: 'BALANCED',
          prepMinutes: 20
        },
        {
          id: 'tpl-pre-1',
          windowType: 'PRE',
          title: 'Banana Toast',
          baseMacros: { carbs: 50, protein: 10, fat: 5, kcal: 285 },
          ingredients: [{ item: 'Toast', quantity: 60, unit: 'g', isScalable: true }],
          constraintTags: [],
          dietaryBuckets: [],
          absorptionType: 'FAST',
          prepMinutes: 5
        }
      ]
      const makeDayPlan = (dateStr: string, hasWorkout: boolean) => ({
        dailyTotals: {
          carbs: hasWorkout ? 210 : 140,
          protein: 110,
          fat: 60,
          calories: hasWorkout ? 1820 : 1540
        },
        windows: [
          {
            type: 'DAILY_BASE',
            slotName: 'Breakfast',
            windowKey: 'DAILY_BASE:breakfast',
            startTime: `${dateStr}T07:00:00.000Z`,
            endTime: `${dateStr}T09:00:00.000Z`,
            targetCarbs: 70,
            targetProtein: 25,
            targetKcal: 450
          },
          {
            type: 'DAILY_BASE',
            slotName: 'Lunch',
            windowKey: 'DAILY_BASE:lunch',
            startTime: `${dateStr}T12:00:00.000Z`,
            endTime: `${dateStr}T14:00:00.000Z`,
            targetCarbs: 70,
            targetProtein: 35,
            targetKcal: 500
          },
          ...(hasWorkout
            ? [
                {
                  type: 'PRE_WORKOUT',
                  windowKey: 'PRE_WORKOUT#1',
                  startTime: `${dateStr}T16:00:00.000Z`,
                  endTime: `${dateStr}T17:00:00.000Z`,
                  targetCarbs: 60,
                  targetProtein: 10,
                  targetKcal: 300
                }
              ]
            : [])
        ]
      })

      const plansByDay = new Map([
        ['2026-02-09', { success: true, skipped: false, plan: makeDayPlan('2026-02-09', true) }],
        ['2026-02-10', { success: true, skipped: false, plan: makeDayPlan('2026-02-10', false) }],
        ['2026-02-11', { success: true, skipped: false, plan: makeDayPlan('2026-02-11', true) }]
      ])
      const nutritionRows = [
        { date: new Date('2026-02-09T00:00:00.000Z'), carbs: 50, carbsGoal: 210 }
      ]

      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
        id: 'plan-1',
        startDate: start,
        updatedAt: new Date(1),
        summaryJson: null,
        meals: []
      } as any)
      vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValue({
        dietaryProfile: [],
        foodAllergies: [],
        foodIntolerances: [],
        lifestyleExclusions: []
      } as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        weight: 70,
        weightSourceMode: 'MANUAL'
      } as any)
      vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 70 } as any)
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue(nutritionRows as any)
      vi.mocked(prisma.mealOptionCatalog.findMany).mockImplementation((async (args?: any) => {
        const wt = args?.where?.windowType
        return wt ? catalog.filter((c) => c.windowType === wt) : catalog
      }) as any)
      const rangeSpy = vi
        .spyOn(metabolicService, 'calculateFuelingPlansForRange')
        .mockResolvedValueOnce(plansByDay as any)

      try {
        await nutritionPlanService.generateDraftPlan('user-1', start, end)

        expect(metabolicService.getNutritionDay).not.toHaveBeenCalled()
        expect(metabolicService.getMealTargetContext).not.toHaveBeenCalled()
        expect(prisma.mealOptionCatalog.findMany).toHaveBeenCalledTimes(1)
        expect(prisma.nutritionPlanMeal.createMany).toHaveBeenCalledTimes(1)

        const created = (vi.mocked(prisma.nutritionPlanMeal.createMany).mock.calls[0]?.[0] as any)
          .data
        expect(created).toHaveLength(8)

        const plannedCarbs: Record<string, number> = {}
        // Compare every generated meal's totals & targets against direct unbatched selectFromCatalog
        for (const row of created) {
          const dateKey = row.date.toISOString().split('T')[0]!
          const dayPlan = plansByDay.get(dateKey)!.plan
          const win = dayPlan.windows.find(
            (w: any) =>
              w.windowKey === row.windowType ||
              `${w.type}:${w.slotName?.toLowerCase()}` === row.windowType
          )!
          const dayNutr = nutritionRows.find((n) => n.date.toISOString().split('T')[0] === dateKey)
          const remaining = Math.max(
            0,
            (dayNutr?.carbsGoal || dayPlan.dailyTotals.carbs) -
              (dayNutr?.carbs || 0) -
              // What the earlier meals of the day already take
              (plannedCarbs[dateKey] ?? 0)
          )
          // What is left is shared by the windows that still need a meal
          const openCarbs = dayPlan.windows
            .slice(dayPlan.windows.indexOf(win))
            .reduce((sum: number, w: any) => sum + w.targetCarbs, 0)
          const share = Math.round((remaining * win.targetCarbs) / openCarbs)
          plannedCarbs[dateKey] = (plannedCarbs[dateKey] ?? 0) + row.mealJson.totals.carbs
          const directOptions = await mealRecommendationService.selectFromCatalog(
            {
              constraints: {
                dietaryProfile: [],
                foodAllergies: [],
                foodIntolerances: [],
                lifestyleExclusions: []
              },
              athlete: { weightKg: 70 },
              targetContext: { dailyCarbStatus: { remaining: share } }
            },
            'MEAL',
            win.type,
            { carbs: win.targetCarbs, protein: win.targetProtein, kcal: win.targetKcal }
          )
          const matchingDirect = directOptions.find((o: any) => o.id === row.mealJson.id)
          expect(matchingDirect).toBeDefined()
          expect(row.mealJson.totals).toEqual(matchingDirect.totals)
          expect(row.mealJson.ingredients).toEqual(matchingDirect.ingredients)
        }
      } finally {
        rangeSpy.mockRestore()
      }
    })
  })
})

describe('metabolicService.calculateFuelingPlansForRange batching (CW-83)', () => {
  const userId = 'user-83'

  const baseSettings = {
    bmr: 1600,
    activityLevel: 'ACTIVE',
    baseCaloriesMode: 'AUTO',
    nonExerciseBaseCalories: null,
    baseProteinPerKg: 1.6,
    baseFatPerKg: 1.0,
    currentCarbMax: 90,
    sodiumTarget: 750,
    sweatRate: null,
    preWorkoutWindow: 90,
    postWorkoutWindow: 60,
    fuelingSensitivity: 1.0,
    fuelState1Trigger: 0.7,
    fuelState1Min: 2.5,
    fuelState1Max: 4.0,
    fuelState2Trigger: 0.85,
    fuelState2Min: 4.5,
    fuelState2Max: 6.5,
    fuelState3Min: 7.0,
    fuelState3Max: 10.0,
    targetAdjustmentPercent: 0,
    mealPattern: null
  }

  // Two completed workouts on different days of a 5-day window, so the fixture proves per-day
  // grouping actually varies day to day rather than every day getting the same plan by accident.
  const allCompletedWorkouts = [
    {
      id: 'w-1',
      title: 'Morning Ride',
      durationSec: 3600,
      type: 'Ride',
      date: new Date('2026-03-01T08:00:00.000Z'),
      intensity: 0.9,
      calories: 600,
      kilojoules: 2500,
      plannedWorkoutId: null
    },
    {
      id: 'w-2',
      title: 'Long Endurance Ride',
      durationSec: 4 * 3600,
      type: 'Ride',
      date: new Date('2026-03-03T09:00:00.000Z'),
      intensity: 0.75,
      calories: 2400,
      kilojoules: 10000,
      plannedWorkoutId: null
    }
  ]

  const withinRange = (date: Date, gte?: Date, lte?: Date) =>
    (!gte || date.getTime() >= gte.getTime()) && (!lte || date.getTime() <= lte.getTime())

  beforeEach(() => {
    vi.clearAllMocks()

    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue(baseSettings as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      weight: 70,
      weightSourceMode: 'MANUAL',
      ftp: 250
    } as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 70 } as any)
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([])
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])

    // Mimic real DB date-range filtering so a single-day query (the per-day loop) and a
    // multi-day query (the batched range) against this same fixture return the correct subset.
    vi.mocked(prisma.workout.findMany).mockImplementation((async (args: any) =>
      allCompletedWorkouts.filter((w) =>
        withinRange(w.date, args?.where?.date?.gte, args?.where?.date?.lte)
      )) as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
  })

  it('produces identical per-day plans to looping calculateFuelingPlanForDate (no behavior regression)', async () => {
    const startDate = new Date('2026-03-01T00:00:00.000Z')
    const endDate = new Date('2026-03-03T00:00:00.000Z')

    const rangeResult = await metabolicService.calculateFuelingPlansForRange(
      userId,
      startDate,
      endDate,
      { persist: false }
    )

    expect(rangeResult.size).toBe(3)

    // Sanity check that the fixture actually exercises different code paths day to day, so the
    // equality assertions below are not vacuously comparing empty/identical plans: 03-01 has the
    // workout and gets workout windows, 03-02 is a rest day and gets baseline windows only.
    const workoutDay = rangeResult.get('2026-03-01')?.plan as any
    const restDay = rangeResult.get('2026-03-02')?.plan as any
    expect(workoutDay.windows.some((w: any) => w.type === 'INTRA_WORKOUT')).toBe(true)
    expect(restDay.windows.every((w: any) => w.type === 'DAILY_BASE')).toBe(true)

    for (let i = 0; i <= 2; i++) {
      const date = new Date(startDate)
      date.setUTCDate(startDate.getUTCDate() + i)
      const dateKey = date.toISOString().split('T')[0] as string

      const loopDay = await metabolicService.calculateFuelingPlanForDate(userId, date, {
        persist: false
      })

      expect(rangeResult.get(dateKey)).toEqual(loopDay)
    }
  })

  it('fetches shared per-user context and range data only once for a multi-day range, not once per day', async () => {
    const startDate = new Date('2026-03-01T00:00:00.000Z')
    const endDate = new Date('2026-03-05T00:00:00.000Z') // 5 days

    const result = await metabolicService.calculateFuelingPlansForRange(
      userId,
      startDate,
      endDate,
      { persist: false }
    )

    expect(result.size).toBe(5)
    expect(getUserNutritionSettings).toHaveBeenCalledTimes(1)
    expect(getUserTimezone).toHaveBeenCalledTimes(1)
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1)
    expect(bodyMetricResolver.resolveEffectiveWeight).toHaveBeenCalledTimes(1)
    expect(prisma.workout.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledTimes(1)
    expect(nutritionRepository.getForUser).toHaveBeenCalledTimes(1)
  })

  it('invokes the dominant fuel-state determination (buildDayFuelingPlan) exactly once per day, not twice', async () => {
    const startDate = new Date('2026-03-01T00:00:00.000Z')
    const endDate = new Date('2026-03-03T00:00:00.000Z') // 3 days

    await metabolicService.calculateFuelingPlansForRange(userId, startDate, endDate, {
      persist: false
    })

    expect(buildDayFuelingPlan).toHaveBeenCalledTimes(3)
  })

  it('calculateFuelingPlanForDate itself also invokes the day builder exactly once per call', async () => {
    // No training follows, so no later day has to be planned for carb loading
    const date = new Date('2026-03-03T00:00:00.000Z')

    await metabolicService.calculateFuelingPlanForDate(userId, date, { persist: false })

    expect(buildDayFuelingPlan).toHaveBeenCalledTimes(1)
  })
})

describe('reconcileLoggedMealsForDate stale automatic completion (CW-832)', () => {
  const date = '2026-02-15'
  const window = {
    type: 'DAILY_BASE',
    slotName: 'Breakfast',
    startTime: '2026-02-15T07:00:00Z',
    endTime: '2026-02-15T09:00:00Z'
  }
  let meals: any[]
  let nutrition: any

  beforeEach(() => {
    vi.clearAllMocks()
    meals = [
      {
        id: 'meal-1',
        date: new Date(date),
        windowType: 'DAILY_BASE:breakfast',
        status: 'DONE',
        actualNutritionItemId: 'food-1',
        mealJson: {
          title: 'Oats',
          ingredients: [{ item: 'Oats' }],
          isLogged: true,
          loggedAt: 'old'
        }
      }
    ]
    nutrition = {
      id: 'nutrition-1',
      breakfast: [],
      lunch: [],
      dinner: [],
      snacks: [],
      fuelingPlan: { windows: [window] }
    }
    vi.mocked(nutritionRepository.getByDate).mockImplementation((async () => nutrition) as any)
    vi.mocked(prisma.nutritionPlan.findMany).mockImplementation((async () => [
      { startDate: new Date('2026-02-09'), endDate: new Date('2026-02-15'), meals }
    ]) as any)
    vi.mocked(prisma.nutritionPlan.findFirst).mockImplementation((async () => ({ meals })) as any)
    vi.mocked(prisma.nutrition.findUnique).mockImplementation((async () => nutrition) as any)
    vi.mocked(prisma.nutritionPlanMeal.update).mockImplementation((async ({ where, data }: any) => {
      const meal = meals.find((meal) => meal.id === where.id)
      Object.assign(meal, data)
      return meal
    }) as any)
  })

  const reconcile = () => nutritionPlanService.reconcileLoggedMealsForDate('user-1', date, 'UTC')

  it.each(['deleted', 'moved'])(
    'clears a %s automatic match and refreshes locks',
    async (action) => {
      if (action === 'moved')
        nutrition.lunch = [{ id: 'food-1', logged_at: '2026-02-15T12:00:00Z' }]
      await reconcile()
      expect(meals[0]).toMatchObject({
        status: 'PLANNED',
        actualNutritionItemId: null,
        mealJson: {
          title: 'Oats',
          ingredients: [{ item: 'Oats' }],
          isLogged: false,
          loggedAt: null
        }
      })
      expect(prisma.nutrition.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            fuelingPlan: {
              windows: [
                expect.objectContaining({
                  isLocked: true,
                  lockedMealId: 'meal-1',
                  lockedMeal: expect.objectContaining({ isLogged: false, loggedAt: null })
                })
              ]
            }
          }
        })
      )
      await reconcile()
      expect(prisma.nutritionPlanMeal.update).toHaveBeenCalledTimes(1)
    }
  )

  it('replaces stale linkage once, never uses one food for two meals, and remains idempotent', async () => {
    nutrition.breakfast = [{ id: 'replacement', logged_at: '2026-02-15T08:00:00Z' }]
    meals.push({ ...meals[0], id: 'meal-2' })
    await reconcile()
    expect(meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'replacement' })
    expect(meals[1]).toMatchObject({ status: 'PLANNED', actualNutritionItemId: null })
    const snapshot = structuredClone(meals)
    await reconcile()
    expect(meals).toEqual(snapshot)
  })

  it('does not take plain water for the meal, but takes a drink with nutrients', async () => {
    meals[0] = { ...meals[0], status: 'PLANNED', actualNutritionItemId: null, mealJson: {} }
    const at = '2026-02-15T08:00:00Z'
    nutrition.snacks = []
    nutrition.breakfast = [
      { id: 'water', entryType: 'HYDRATION', water_ml: 500, calories: 0, logged_at: at }
    ]

    await reconcile()
    expect(meals[0]).toMatchObject({ status: 'PLANNED', actualNutritionItemId: null })

    nutrition.breakfast.push({
      id: 'shake',
      name: 'Protein shake',
      water_ml: 300,
      calories: 200,
      logged_at: at
    })
    await reconcile()
    expect(meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'shake' })
  })

  it('preserves skipped and manual completion even when intake matches', async () => {
    meals[0].status = 'SKIPPED'
    meals.push({
      id: 'manual',
      date: new Date(date),
      windowType: 'DAILY_BASE:breakfast',
      status: 'DONE',
      actualNutritionItemId: null,
      mealJson: { title: 'Manual', completedAt: 'explicit' }
    })
    nutrition.breakfast = [{ id: 'replacement', logged_at: '2026-02-15T08:00:00Z' }]
    const snapshot = structuredClone(meals)
    await reconcile()
    expect(meals).toEqual(snapshot)
    expect(prisma.nutritionPlanMeal.update).not.toHaveBeenCalled()
  })

  it('clears legacy logged markers without linkage and preserves explicit completion on linked meals', async () => {
    meals[0].actualNutritionItemId = null
    meals.push({
      ...structuredClone(meals[0]),
      id: 'explicit',
      actualNutritionItemId: 'deleted',
      mealJson: { ...meals[0].mealJson, completedAt: 'manual-completion' }
    })
    await reconcile()
    expect(meals[0]).toMatchObject({
      status: 'PLANNED',
      actualNutritionItemId: null,
      mealJson: { isLogged: false, loggedAt: null }
    })
    expect(meals[1]).toMatchObject({
      status: 'DONE',
      actualNutritionItemId: null,
      mealJson: { completedAt: 'manual-completion', isLogged: false, loggedAt: null }
    })
  })

  it('retains all state when no nutrition record exists', async () => {
    nutrition = null
    const snapshot = structuredClone(meals)
    expect(await reconcile()).toEqual([])
    expect(meals).toEqual(snapshot)
    expect(prisma.nutrition.update).not.toHaveBeenCalled()
  })
})

describe('carbohydrate of a ticked off meal whose food was imported (CW-1495)', () => {
  const window = {
    type: 'DAILY_BASE',
    slotName: 'Breakfast',
    startTime: '2026-02-13T08:00:00.000Z',
    endTime: '2026-02-13T09:00:00.000Z'
  }
  const meal = {
    windowType: dailyBaseWindowKey('Breakfast'),
    status: 'DONE',
    mealJson: { completedAt: window.startTime, totals: { carbs: 90 } }
  }
  const food = (carbs: number) => ({
    id: 'yazio-1',
    mealType: 'breakfast',
    carbs,
    at: new Date('2026-02-13T08:15:00.000Z')
  })

  it.each([
    ['nothing was logged', [], 90],
    ['the same breakfast was logged', [food(90)], 0],
    ['a part of it was logged', [food(30)], 60]
  ])('counts it once when %s', (_case, items, expected) => {
    expect(nutritionPlanService.assignedCarbs([meal], [window], items)).toBeCloseTo(expected)
  })
})
