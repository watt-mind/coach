import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../../../server/utils/repositories/nutritionRepository'
import { assertQuotaAllowed } from '../../../../../server/utils/quotas/http'
import { generateStructuredAnalysis } from '../../../../../server/utils/gemini'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { nutritionPlanService } from '../../../../../server/utils/services/nutritionPlanService'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import { getUserTimezone } from '../../../../../server/utils/date'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../../server/utils/repositories/nutritionRepository')
    >()
  return {
    ...actual,
    nutritionRepository: {
      getByDate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateWithVersionCheck: vi.fn()
    }
  }
})

vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))

vi.mock('../../../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn()
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../server/utils/date')>()
  return {
    ...actual,
    getUserTimezone: vi.fn(async () => 'UTC')
  }
})

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn().mockResolvedValue({ plan: { windows: [] } }),
    recloseDays: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileLoggedMealsForDate: vi.fn() }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/nutrition/[id]/log.post')
  return mod.default
}

describe('POST /api/nutrition/:id/log', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [
        {
          name: 'Banana',
          calories: 90,
          protein: 1,
          carbs: 23,
          fat: 0,
          logged_at: '2026-07-21T12:00:00.000Z',
          mealType: 'lunch'
        }
      ]
    } as any)
  })

  it('calls no AI when the allowance is used up or the entry is too long (CW-1242)', async () => {
    const handler = await getHandler()
    const log = (query: string) => handler({ params: { id: '2026-07-21' }, body: { query } } as any)

    await expect(log('a'.repeat(2001))).rejects.toMatchObject({ statusCode: 400 })
    expect(assertQuotaAllowed).not.toHaveBeenCalled()

    vi.mocked(assertQuotaAllowed).mockRejectedValueOnce(
      Object.assign(new Error('Quota exceeded'), { statusCode: 429 })
    )
    await expect(log('ate a banana')).rejects.toMatchObject({ statusCode: 429 })
    expect(vi.mocked(assertQuotaAllowed).mock.calls[0]!.slice(0, 2)).toEqual([
      'user-1',
      'nutrition_log'
    ])
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('reports a saved drink as saved when the fueling plan cannot be read', async () => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [{ name: 'Water', calories: 0, entryType: 'HYDRATION', waterMl: 500 }]
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockRejectedValueOnce(
      new Error('database unavailable')
    )
    const handler = await getHandler()

    await expect(
      handler({ params: { id: '2026-07-21' }, body: { query: '500 ml water' } } as any)
    ).resolves.toMatchObject({ success: true, hydration: [{ fluidMl: 500, intraWorkout: null }] })
    expect(nutritionRepository.create).toHaveBeenCalledTimes(1)
  })

  it('merges the meal-array change and recalculated totals into a single version-checked write', async () => {
    const existing = {
      id: 'n1',
      date: new Date('2026-07-21T00:00:00Z'),
      updatedAt: new Date('2026-07-21T10:00:00Z'),
      breakfast: [],
      lunch: [],
      dinner: [],
      snacks: []
    }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(existing as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue({
      ...existing,
      lunch: [{ id: 'x', name: 'Banana' }]
    } as any)

    const handler = await getHandler()
    await handler({
      params: { id: '2026-07-21' },
      body: { query: 'ate a banana', mealType: 'lunch' }
    } as any)

    expect(nutritionRepository.update).not.toHaveBeenCalled()
    expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
    const [id, updatedAt, data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock
      .calls[0]!
    expect(id).toBe('n1')
    expect(updatedAt).toBe(existing.updatedAt)
    expect(data.lunch).toHaveLength(1)
    expect(typeof data.calories).toBe('number')
  })

  it.each(['25:10', '24:30', '12:75'])(
    'uses the scheduled meal time instead of %s',
    async (time) => {
      const existing = {
        id: 'n1',
        date: new Date('2026-07-21T00:00:00Z'),
        updatedAt: new Date('2026-07-21T10:00:00Z'),
        lunch: []
      }
      vi.mocked(getUserNutritionSettings).mockResolvedValue({
        mealPattern: [{ name: 'Lunch', time: '12:30' }]
      } as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [{ name: 'Banana', calories: 90, logged_at: time, mealType: 'lunch' }]
      } as any)
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue(existing as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(existing as any)

      const handler = await getHandler()
      await handler({
        params: { id: '2026-07-21' },
        body: { query: 'ate a banana', mealType: 'lunch' }
      } as any)

      const [, , data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]!
      expect((data.lunch as any)[0].logged_at).toBe('2026-07-21T12:30:00.000Z')
    }
  )

  it('counts every drink of the session up to the logged one (CW-1391)', async () => {
    const drink = (logged_at: string, waterMl: number) => ({
      name: 'Water',
      calories: 0,
      entryType: 'HYDRATION',
      waterMl,
      logged_at
    })
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [drink('2026-07-21T10:20:00.000Z', 200), drink('2026-07-21T10:30:00.000Z', 100)]
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      id: 'n1',
      snacks: [
        { name: 'Water', entryType: 'HYDRATION', water_ml: 900, logged_at: '2026-07-21T08:00:00Z' },
        { name: 'Water', entryType: 'HYDRATION', water_ml: 200, logged_at: '2026-07-21T10:10:00Z' }
      ]
    } as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockImplementation(
      async (_id: string, _at: Date, data: any) => data
    )
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockResolvedValueOnce({
      plan: {
        windows: [
          {
            type: 'INTRA_WORKOUT',
            startTime: '2026-07-21T10:00:00Z',
            endTime: '2026-07-21T11:00:00Z',
            targetFluid: 1000
          }
        ]
      }
    } as any)

    const result = await (
      await getHandler()
    )({ params: { id: '2026-07-21' }, body: { query: 'two sips' } } as any)

    expect(result.hydration![0].intraWorkout).toMatchObject({ loggedMl: 500 })
  })

  it.each([
    ['a drink of the same meal', '08:10', undefined, 500],
    ['a small drink of the same meal', '08:10', 150, 400],
    ['a drink without a time', undefined, undefined, 500],
    ['a drink hours later', '15:00', undefined, 900]
  ])('counts %s once with the water assumed for food (CW-1391)', async (_, at, ml, total) => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [
        { name: 'Porridge', calories: 300, mealType: 'breakfast', logged_at: '08:00' },
        { name: 'Water', calories: 0, entryType: 'HYDRATION', waterMl: ml ?? 500, logged_at: at }
      ]
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)

    await (
      await getHandler()
    )({ params: { id: '2026-07-21' }, body: { query: 'food' } } as any)

    expect(vi.mocked(nutritionRepository.create).mock.calls[0]![0].waterMl).toBe(total)
  })

  it('returns a 409 conflict instead of silently dropping a concurrent log entry', async () => {
    const existing = {
      id: 'n1',
      date: new Date('2026-07-21T00:00:00Z'),
      updatedAt: new Date('2026-07-21T10:00:00Z'),
      breakfast: [],
      lunch: [],
      dinner: [],
      snacks: []
    }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(existing as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(
      CONCURRENT_UPDATE_CONFLICT
    )

    const handler = await getHandler()
    await expect(
      handler({
        params: { id: '2026-07-21' },
        body: { query: 'ate a banana', mealType: 'lunch' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 409 })
  })
  it('answers with the items as saved, and keeps a chosen meal (CW-1460)', async () => {
    const entryId = '11111111-1111-4111-8111-111111111111'
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)

    const result: any = await (
      await getHandler()
    )({
      params: { id: '2026-07-21' },
      body: { query: 'ate a banana', mealType: 'breakfast', mealChosen: true, entryId }
    } as any)

    const saved: any = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
    expect(result.itemsAdded).toEqual(saved.breakfast)
    expect(result.itemsAdded).toMatchObject([
      { id: `${entryId}-1`, source: 'ai', mealChosen: true }
    ])
  })

  it('keeps a sports drink in the meal that the athlete named', async () => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [
        {
          name: 'Sports drink',
          calories: 160,
          carbs: 40,
          entryType: 'HYDRATION',
          waterMl: 500,
          mealType: 'dinner',
          mealStated: true,
          logged_at: '00:30'
        }
      ]
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)
    const handler = await getHandler()

    await handler({ params: { id: '2026-07-21' }, body: { query: 'for dinner' } } as any)

    expect(vi.mocked(nutritionRepository.create).mock.calls[0]![0]).toMatchObject({
      dinner: [{ name: 'Sports drink', carbs: 40 }],
      snacks: []
    })
  })

  describe.each(['create', 'update'] as const)('%s beverage logs', (mode) => {
    it.each([
      { name: 'Sports drink', calories: 160, protein: 0, carbs: 40, fat: 0 },
      { name: 'Recovery shake', calories: 260, protein: 20, carbs: 30, fat: 7 }
    ])(
      'preserves $name nutrition, metadata and fluid in stored and returned items',
      async (macros) => {
        const beverage = {
          ...macros,
          entryType: 'HYDRATION',
          mealType: 'lunch',
          waterMl: 500,
          fiber: 2,
          sugar: 25,
          absorptionType: 'RAPID',
          amount: 500,
          unit: 'ml',
          quantity: '1 bottle',
          logged_at: '12:00'
        }
        const food = {
          name: 'Banana',
          calories: 90,
          protein: 1,
          carbs: 23,
          fat: 0,
          mealType: 'snacks',
          logged_at: '12:00'
        }
        const existing = {
          id: 'n1',
          date: new Date('2026-07-21T00:00:00Z'),
          updatedAt: new Date('2026-07-21T10:00:00Z'),
          breakfast: [],
          lunch: [],
          dinner: [],
          snacks: [{ name: 'Water', entryType: 'HYDRATION', water_ml: 100, calories: 0 }]
        }
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({ items: [food, beverage] })
        vi.mocked(nutritionRepository.getByDate).mockResolvedValue(
          mode === 'update' ? (existing as any) : null
        )
        vi.mocked(nutritionRepository.create).mockResolvedValue(existing as any)
        vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(existing as any)
        const result = await (
          await getHandler()
        )({
          params: { id: '2026-07-21' },
          body: { query: 'banana and 500 ml sports drink' }
        } as any)
        const data =
          mode === 'create'
            ? vi.mocked(nutritionRepository.create).mock.calls[0]![0]
            : vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
        const expected = {
          ...beverage,
          mealType: undefined,
          logged_at: '2026-07-21T12:00:00.000Z',
          water_ml: 500,
          fluidMl: 500,
          hydrationContributionMl: 500,
          source: 'ai'
        }
        expect(data.snacks).toHaveLength(mode === 'create' ? 2 : 3)
        expect(data.snacks).toEqual(expect.arrayContaining([expect.objectContaining(expected)]))
        expect(data).toMatchObject({
          calories: macros.calories + 90,
          protein: macros.protein + 1,
          carbs: macros.carbs + 23,
          fat: macros.fat,
          fiber: 2,
          sugar: 25,
          waterMl: mode === 'create' ? 500 : 600
        })
        expect(result.itemsAdded).toHaveLength(2)
        expect(result.itemsAdded).toEqual(
          expect.arrayContaining([expect.objectContaining(expected)])
        )
        expect(result.hydration).toEqual([
          expect.objectContaining({ date: '2026-07-21', fluidMl: 500 })
        ])
        expect(nutritionRepository.update).not.toHaveBeenCalled()
        if (mode === 'update') {
          expect(nutritionRepository.create).not.toHaveBeenCalled()
          expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledWith(
            'n1',
            existing.updatedAt,
            data
          )
        } else {
          expect(data).toMatchObject({ userId: 'user-1', date: existing.date })
          expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
        }
        expect(metabolicService.calculateFuelingPlanForDate).toHaveBeenCalledWith(
          'user-1',
          existing.date,
          { persist: true }
        )
        expect(nutritionPlanService.reconcileLoggedMealsForDate).toHaveBeenCalledWith(
          'user-1',
          existing.date,
          'UTC'
        )
      }
    )
  })

  it.each([true, false])('keeps water zero-energy with AI hydration=%s', async (aiHydration) => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: aiHydration
        ? [
            {
              name: 'Water',
              entryType: 'HYDRATION',
              waterMl: 500,
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0
            }
          ]
        : []
    })
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)
    const result = await (
      await getHandler()
    )({
      params: { id: '2026-07-21' },
      body: { query: '500 ml water' }
    } as any)
    const data = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
    expect(data.snacks).toHaveLength(1)
    expect(data).toMatchObject({ calories: 0, protein: 0, carbs: 0, fat: 0, waterMl: 500 })
    expect(result.itemsAdded).toHaveLength(1)
    expect(result.itemsAdded![0]).toMatchObject({ calories: 0, water_ml: 500 })
    expect(result.hydration![0]).toMatchObject({ fluidMl: 500 })
  })

  it('returns 409 on a concurrent beverage create without reconciling', async () => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [
        {
          name: 'Sports drink',
          entryType: 'HYDRATION',
          waterMl: 500,
          calories: 160,
          protein: 0,
          carbs: 40,
          fat: 0
        }
      ]
    })
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockRejectedValueOnce({ code: 'P2002' })
    await expect(
      (await getHandler())({
        params: { id: '2026-07-21' },
        body: { query: '500 ml sports drink' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(nutritionPlanService.reconcileLoggedMealsForDate).not.toHaveBeenCalled()
  })

  describe('daylight-saving local wall-clock (CW-792)', () => {
    const setupCreate = (timezone: string, mealPattern: unknown = []) => {
      vi.mocked(getUserTimezone).mockResolvedValue(timezone)
      vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern } as any)
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
      vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)
    }

    const loggedAtOf = (result: any) => result.itemsAdded[0].logged_at as string

    it.each([
      {
        name: 'spring forward',
        dateStr: '2026-03-08',
        expected: '2026-03-08T12:00:00.000Z'
      },
      {
        name: 'fall back',
        dateStr: '2026-11-01',
        expected: '2026-11-01T13:00:00.000Z'
      }
    ])('resolves explicit 08:00 on $name to $expected', async ({ dateStr, expected }) => {
      setupCreate('America/New_York')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [
          {
            name: 'Oatmeal',
            calories: 150,
            protein: 5,
            carbs: 27,
            fat: 3,
            mealType: 'breakfast',
            logged_at: '08:00'
          }
        ]
      } as any)

      const handler = await getHandler()
      const result = await handler({
        params: { id: dateStr },
        body: { query: 'oatmeal at 8am', mealType: 'breakfast' }
      } as any)

      expect(loggedAtOf(result)).toBe(expected)
      const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
      expect(payload.date).toEqual(new Date(`${dateStr}T00:00:00Z`))
      expect((payload.breakfast! as any)[0]).toMatchObject({ logged_at: expected })
      expect(result.itemsAdded![0]).toMatchObject({ logged_at: expected })
    })

    it.each([
      {
        name: 'spring forward',
        dateStr: '2026-03-08',
        expected: '2026-03-08T12:00:00.000Z'
      },
      {
        name: 'fall back',
        dateStr: '2026-11-01',
        expected: '2026-11-01T13:00:00.000Z'
      }
    ])(
      'anchors missing time to the breakfast schedule on $name ($expected)',
      async ({ dateStr, expected }) => {
        setupCreate('America/New_York', [{ name: 'breakfast', time: '08:00' }])
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          items: [
            {
              name: 'Oatmeal',
              calories: 150,
              protein: 5,
              carbs: 27,
              fat: 3,
              mealType: 'breakfast'
            }
          ]
        } as any)

        const handler = await getHandler()
        const result = await handler({
          params: { id: dateStr },
          body: { query: 'oatmeal', mealType: 'breakfast' }
        } as any)

        expect(loggedAtOf(result)).toBe(expected)
        const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
        expect(payload.date).toEqual(new Date(`${dateStr}T00:00:00Z`))
        expect((payload.breakfast! as any)[0]).toMatchObject({ logged_at: expected })
      }
    )

    it.each([
      {
        name: 'spring forward',
        dateStr: '2026-03-08',
        expected: '2026-03-08T12:00:00.000Z'
      },
      {
        name: 'fall back',
        dateStr: '2026-11-01',
        expected: '2026-11-01T13:00:00.000Z'
      }
    ])('resolves AI hydration 08:00 on $name to $expected', async ({ dateStr, expected }) => {
      setupCreate('America/New_York')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [
          {
            name: 'Water',
            entryType: 'HYDRATION',
            waterMl: 500,
            calories: 0,
            protein: 0,
            carbs: 0,
            fat: 0,
            logged_at: '08:00'
          }
        ]
      } as any)

      const handler = await getHandler()
      const result = await handler({
        params: { id: dateStr },
        body: { query: '500 ml water at 8am' }
      } as any)

      expect(loggedAtOf(result)).toBe(expected)
      const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
      expect(payload.date).toEqual(new Date(`${dateStr}T00:00:00Z`))
      expect((payload.snacks! as any)[0]).toMatchObject({ logged_at: expected, water_ml: 500 })
      expect(result.hydration).toEqual([expect.objectContaining({ date: dateStr, fluidMl: 500 })])
    })

    it('resolves 08:00 on an ordinary EDT date to 12:00Z', async () => {
      const dateStr = '2026-07-21'
      setupCreate('America/New_York')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [
          {
            name: 'Oatmeal',
            calories: 150,
            protein: 5,
            carbs: 27,
            fat: 3,
            mealType: 'breakfast',
            logged_at: '08:00'
          }
        ]
      } as any)

      const handler = await getHandler()
      const result = await handler({
        params: { id: dateStr },
        body: { query: 'oatmeal at 8am', mealType: 'breakfast' }
      } as any)

      expect(loggedAtOf(result)).toBe('2026-07-21T12:00:00.000Z')
      const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
      expect(payload.date).toEqual(new Date('2026-07-21T00:00:00Z'))
    })

    it('resolves 12:00 UTC on an ordinary date to 12:00Z', async () => {
      const dateStr = '2026-07-21'
      setupCreate('UTC')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [
          {
            name: 'Banana',
            calories: 90,
            protein: 1,
            carbs: 23,
            fat: 0,
            mealType: 'lunch',
            logged_at: '12:00'
          }
        ]
      } as any)

      const handler = await getHandler()
      const result = await handler({
        params: { id: dateStr },
        body: { query: 'banana at noon', mealType: 'lunch' }
      } as any)

      expect(loggedAtOf(result)).toBe('2026-07-21T12:00:00.000Z')
      const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
      expect(payload.date).toEqual(new Date('2026-07-21T00:00:00Z'))
    })

    it('passes absolute ISO timestamps through unchanged', async () => {
      const dateStr = '2026-03-08'
      setupCreate('America/New_York')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [
          {
            name: 'Banana',
            calories: 90,
            protein: 1,
            carbs: 23,
            fat: 0,
            mealType: 'lunch',
            logged_at: '2026-03-08T12:00:00.000Z'
          }
        ]
      } as any)

      const handler = await getHandler()
      const result = await handler({
        params: { id: dateStr },
        body: { query: 'banana', mealType: 'lunch' }
      } as any)

      expect(loggedAtOf(result)).toBe('2026-03-08T12:00:00.000Z')
      const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0]
      expect(payload.date).toEqual(new Date('2026-03-08T00:00:00Z'))
    })
  })

  describe('an entry without a time (CW-1193)', () => {
    const schedule = [
      { name: 'Breakfast', time: '07:00' },
      { name: 'Lunch', time: '12:00' }
    ]

    afterEach(() => {
      vi.useRealTimers()
    })

    async function logAt(now: string, mealType: string, date = '2026-07-21') {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
      vi.mocked(getUserTimezone).mockResolvedValue('Europe/Budapest')
      vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: schedule } as any)
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
      vi.mocked(nutritionRepository.create).mockImplementation(async (data: any) => data)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        items: [{ name: 'Yoghurt', calories: 60, protein: 5, carbs: 4, fat: 3, mealType }]
      } as any)
      await (
        await getHandler()
      )({ params: { id: date }, body: { query: '100gr yoghurt', mealType } } as any)
      const payload = vi.mocked(nutritionRepository.create).mock.calls[0]![0] as any
      return payload[mealType][0].logged_at
    }

    it('uses the current time around the usual time of the meal', async () => {
      expect(await logAt('2026-07-21T06:25:00Z', 'breakfast')).toBe('2026-07-21T06:25:00.000Z')
    })

    it('uses the current time for a snack', async () => {
      expect(await logAt('2026-07-21T19:10:00Z', 'snacks')).toBe('2026-07-21T19:10:00.000Z')
    })

    it('keeps the schedule for a meal logged much later or on another day', async () => {
      expect(await logAt('2026-07-21T18:00:00Z', 'breakfast')).toBe('2026-07-21T05:00:00.000Z')
      vi.mocked(nutritionRepository.create).mockClear()
      expect(await logAt('2026-07-22T05:10:00Z', 'breakfast')).toBe('2026-07-21T05:00:00.000Z')
    })

    it('asks the model for amount and unit', async () => {
      await logAt('2026-07-21T06:25:00Z', 'breakfast')
      expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain(
        'amount 100 and unit "g"'
      )
    })
  })

  it('does not add text-read water when the model returned items (CW-1271)', async () => {
    const existing = {
      id: 'n1',
      date: new Date('2026-07-21T00:00:00Z'),
      updatedAt: new Date('2026-07-21T10:00:00Z'),
      lunch: [],
      snacks: []
    }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(existing as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(existing as any)

    const handler = await getHandler()
    await handler({
      params: { id: '2026-07-21' },
      body: { query: 'a banana and a glass of water', mealType: 'lunch' }
    } as any)

    const [, , data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]!
    expect(data.lunch).toHaveLength(1)
    expect(data.snacks).toBeUndefined()
  })

  it.each([
    [{ name: 'Kávé', amount: 2, unit: 'cup' }, 480],
    [{ name: 'Vizet ittam' }, 250],
    [{ name: 'Water', amount: 500, unit: 'ml' }, 500],
    [{ name: 'Sör', amount: 33, unit: 'cl' }, 330],
    [{ name: 'Tej', amount: 2, unit: 'dl' }, 200],
    [{ name: 'Tea', quantity: '2,5 dl' }, 250],
    [{ name: 'Tea', quantity: '2 glasses' }, 500],
    [{ name: 'Izoital', amount: 30, unit: 'g' }, 250]
  ])('counts a drink the model returned without a volume: %o (CW-1277)', async (drink, ml) => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [{ ...drink, entryType: 'HYDRATION', calories: 0, protein: 0, carbs: 0, fat: 0 }]
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)

    const handler = await getHandler()
    const result: any = await handler({
      params: { id: '2026-07-21' },
      body: { query: 'drink' }
    } as any)

    expect(vi.mocked(nutritionRepository.create).mock.calls[0]![0].waterMl).toBeGreaterThan(0)
    expect(result.hydration[0].fluidMl).toBe(ml)
  })

  it.each([
    ['the chosen meal wins over a guessed one', true, false, 'dinner', true],
    ['a meal named in the text wins over the chosen one', true, true, 'breakfast', true],
    ['a meal named in the text counts as chosen (CW-1460)', false, true, 'breakfast', true],
    ['a guessed meal wins over a default one', false, false, 'breakfast', undefined],
    [
      'a guessed meal wins for clients that do not say who chose',
      undefined,
      false,
      'breakfast',
      undefined
    ]
  ])('%s', async (_, mealChosen, mealStated, meal, isChosen) => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      items: [
        { name: 'Oatmeal', calories: 300, mealType: 'breakfast', mealStated, logged_at: '08:00' }
      ]
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)

    await (
      await getHandler()
    )({
      params: { id: '2026-07-21' },
      body: { query: 'oatmeal', mealType: 'dinner', mealChosen }
    } as any)

    const data = vi.mocked(nutritionRepository.create).mock.calls[0]![0] as any
    expect(data[meal]).toHaveLength(1)
    expect(data[meal][0]).not.toHaveProperty('mealStated')
    expect(data[meal][0].mealChosen).toBe(isChosen)
  })

  it('reads and saves an entry that is sent again only once (CW-1428)', async () => {
    const entryId = '7b0d0c5e-3f0f-4d0e-9a56-0f0a4a4f5a11'
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(nutritionRepository.create).mockResolvedValue({ id: 'n1' } as any)
    const handler = await getHandler()
    const send = () =>
      handler({ params: { id: '2026-07-21' }, body: { query: 'banana', entryId } } as any)
    await send()
    const day = vi.mocked(nutritionRepository.create).mock.calls[0]![0] as any

    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(day)
    vi.mocked(nutritionPlanService.reconcileLoggedMealsForDate).mockClear()
    await expect(send()).resolves.toMatchObject({ success: true, itemsAdded: day.lunch })
    // The first request may have stopped before it got that far
    expect(nutritionPlanService.reconcileLoggedMealsForDate).toHaveBeenCalledOnce()
    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(1)
    expect(assertQuotaAllowed).toHaveBeenCalledTimes(1)

    // The first request was still being read when the second one came in
    vi.mocked(nutritionRepository.getByDate).mockResolvedValueOnce(null)
    await expect(send()).resolves.toMatchObject({ success: true })
    expect(nutritionRepository.create).toHaveBeenCalledTimes(1)
    expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()

    // Its food was deleted before a late retry (CW-1602)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      id: 'n1',
      rawJson: { deletedEntries: [`${entryId}-1`] }
    } as any)
    vi.mocked(generateStructuredAnalysis).mockClear()
    await expect(send()).resolves.toMatchObject({ success: true, itemsAdded: [] })
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
    expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
  })
})

describe('water of a text entry', () => {
  beforeEach(() => {
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.create)
      .mockReset()
      .mockResolvedValue({ id: 'n1' } as any)
  })

  const saved = async (items: any[]) => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({ items } as any)
    const handler = await getHandler()
    await handler({ params: { id: '2026-07-21' }, body: { query: 'entry' } } as any)
    return (vi.mocked(nutritionRepository.create).mock.calls[0]![0] as any).snacks
  }
  const water = { name: 'Water', calories: 0, entryType: 'HYDRATION', waterMl: 500 }

  it('refuses a negative value from the reading of the entry', async () => {
    await expect(saved([{ name: 'Correction', calories: -200 }])).rejects.toMatchObject({
      statusCode: 400
    })
    expect(nutritionRepository.create).not.toHaveBeenCalled()
  })

  it('adds to a synced total when it is logged on its own', async () => {
    expect((await saved([water]))[0].addsToSyncedTotal).toBe(true)
  })

  it('does not when it belongs to a meal', async () => {
    const food = { name: 'Banana', calories: 90, protein: 1, carbs: 23, fat: 0 }
    const snacks = await saved([food, water])

    expect(snacks.find((item: any) => item.name === 'Water').addsToSyncedTotal).toBeUndefined()
  })
})
