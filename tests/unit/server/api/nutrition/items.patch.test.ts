import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../../../server/utils/repositories/nutritionRepository'
import { nutritionPlanService } from '../../../../../server/utils/services/nutritionPlanService'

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
      getById: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateWithVersionCheck: vi.fn()
    }
  }
})

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn().mockResolvedValue({ plan: {} }),
    recloseDays: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileLoggedMealsForDate: vi.fn() }
}))

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn().mockResolvedValue({})
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC')
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/nutrition/[id]/items.patch')
  return mod.default
}

const baseNutrition = () => ({
  id: 'n1',
  date: new Date('2026-07-21T00:00:00Z'),
  updatedAt: new Date('2026-07-21T10:00:00Z'),
  breakfast: [{ id: 'item-1', name: 'Eggs', calories: 100, protein: 10, carbs: 1, fat: 5 }],
  lunch: [],
  dinner: [],
  snacks: []
})

describe('PATCH /api/nutrition/:id/items', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
  })

  it.each([
    ['add', { name: 'Feast', calories: 999999 }],
    ['update', { id: 'item-1', name: 'Eggs', protein: 99999 }]
  ])('refuses an implausible figure on %s', async (action, item) => {
    vi.mocked(nutritionRepository.getById).mockResolvedValue(baseNutrition() as any)
    const handler = await getHandler()

    await expect(
      handler({ params: { id: 'n1' }, body: { action, mealType: 'breakfast', item } } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
  })

  it('returns the stored food with a conflicting edit, so that the editor can keep its draft', async () => {
    const day = baseNutrition()
    day.breakfast[0] = { ...day.breakfast[0]!, amount: 150 } as any
    vi.mocked(nutritionRepository.getById).mockResolvedValue(day as any)
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: 'n1' },
        body: {
          action: 'update',
          mealType: 'breakfast',
          item: { id: 'item-1', name: 'Eggs', amount: 175 },
          original: { id: 'item-1', name: 'Eggs', amount: 100 }
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { reload: true, mealType: 'breakfast', stored: { amount: 150 } }
    })
  })

  it('refuses a day that is not in the calendar', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: '2026-02-29' },
        body: { action: 'add', mealType: 'breakfast', item: { name: 'Eggs', calories: 100 } }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(nutritionRepository.create).not.toHaveBeenCalled()
    expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
  })

  it.each([true, undefined])(
    'stores whether the meal of new food was chosen: %s',
    async (chosen) => {
      vi.mocked(nutritionRepository.getById).mockResolvedValue(baseNutrition() as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(
        baseNutrition() as any
      )
      const { items } = (await (
        await getHandler()
      )({
        params: { id: 'n1' },
        body: { action: 'add', mealType: 'lunch', mealChosen: chosen, item: { name: 'Rice' } }
      } as any)) as any
      expect(items.at(-1).mealChosen).toBe(chosen)
    }
  )

  describe('cross-meal move (action: update)', () => {
    it('commits the source-meal removal and target-meal addition as a single atomic write', async () => {
      const nutrition = baseNutrition()
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue({
        ...nutrition,
        breakfast: [],
        lunch: [{ id: 'item-1', name: 'Eggs', calories: 100, protein: 10, carbs: 1, fat: 5 }]
      } as any)

      const handler = await getHandler()
      await handler({
        params: { id: 'n1' },
        body: {
          action: 'update',
          mealType: 'lunch',
          item: { id: 'item-1', name: 'Eggs', calories: 100, protein: 10, carbs: 1, fat: 5 }
        }
      } as any)

      // The old, buggy implementation issued a separate write to clear the
      // source meal before writing the target meal. That plain `update` path
      // must never be used for this mutation any more.
      expect(nutritionRepository.update).not.toHaveBeenCalled()

      // Exactly one write should have happened, and it must contain BOTH the
      // source meal (now without the item) and the target meal (now with the
      // item) in the same payload — so a failure of this single call can
      // never leave the item in neither meal.
      expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
      const [, , data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]!
      expect(data.breakfast).toEqual([])
      expect(data.lunch).toEqual([expect.objectContaining({ id: 'item-1', name: 'Eggs' })])
    })

    it('never leaves the item lost when the single write fails', async () => {
      const nutrition = baseNutrition()
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockRejectedValue(
        new Error('database unavailable')
      )

      const handler = await getHandler()
      await expect(
        handler({
          params: { id: 'n1' },
          body: {
            action: 'update',
            mealType: 'lunch',
            item: { id: 'item-1', name: 'Eggs', calories: 100, protein: 10, carbs: 1, fat: 5 }
          }
        } as any)
      ).rejects.toThrow('database unavailable')

      // Only the single atomic write was attempted (and it failed) — there is
      // no earlier "remove from source" write that could have already
      // succeeded while this one failed, which is exactly the lost-update bug
      // being fixed.
      expect(nutritionRepository.update).not.toHaveBeenCalled()
      expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
    })
  })

  describe('amounts of zero or less (CW-1391)', () => {
    const send = async (action: 'add' | 'update', amount: unknown, stored: Record<string, any>) => {
      const nutrition = { ...baseNutrition(), breakfast: [{ id: 'oats', name: 'Oats', ...stored }] }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const item = { ...(action === 'update' ? { id: 'oats' } : {}), name: 'Oats', amount }
      return (await getHandler())({
        params: { id: 'n1' },
        body: { action, mealType: 'breakfast', item }
      } as any)
    }

    it.each([
      ['add', 0],
      ['add', -50],
      ['update', 0],
      ['update', -50],
      ['update', '']
    ] as const)('refuses to %s %j', async (action, amount) => {
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockClear()
      await expect(send(action, amount, { amount: 100, calories: 380 })).rejects.toMatchObject({
        statusCode: 400
      })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })

    it('still edits an item that was stored without an amount', async () => {
      await expect(send('update', 0, { calories: 380 })).resolves.toBeTruthy()
      await expect(send('update', null, { calories: 380 })).resolves.toBeTruthy()
    })

    it('refuses another food put in place of an item with no portion', async () => {
      vi.mocked(nutritionRepository.getById).mockResolvedValue({
        ...baseNutrition(),
        breakfast: [{ id: 'oats', name: 'Oats', calories: 380 }]
      } as any)

      await expect(
        (await getHandler())({
          params: { id: 'n1' },
          body: {
            action: 'update',
            mealType: 'breakfast',
            replaced: true,
            item: { id: 'oats', name: 'Rice', calories: 100, amount: 0 }
          }
        } as any)
      ).rejects.toMatchObject({ statusCode: 400 })
    })
  })

  it.each(['fitbit', 'yazio'])(
    'marks a %s item moved here as corrected (CW-1391)',
    async (source) => {
      const nutrition = {
        ...baseNutrition(),
        breakfast: [{ id: 'a', name: 'Eggs', source, logged_at: '2026-07-21T07:00:00.000Z' }]
      }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck)
        .mockReset()
        .mockResolvedValue(nutrition as any)

      await (
        await getHandler()
      )({
        params: { id: 'n1' },
        body: {
          action: 'update',
          mealType: 'lunch',
          item: { id: 'a', name: 'Eggs', logged_at: '2026-07-21T12:00:00.000Z' }
        }
      } as any)

      const data = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      expect((data.lunch as any[])[0]).toMatchObject({
        [`${source}TimeDerived`]: false,
        [`${source}MealDerived`]: false
      })
    }
  )

  it('scales the stored nutrients for an update that gives only the amount', async () => {
    const nutrition = {
      ...baseNutrition(),
      breakfast: [
        {
          id: 'oats',
          name: 'Oats',
          amount: 100,
          unit: 'g',
          calories: 380,
          carbs: 64,
          protein: 13,
          fat: 7
        }
      ]
    }
    vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'n1' },
      body: {
        action: 'update',
        mealType: 'breakfast',
        item: { id: 'oats', name: 'Oats', amount: 200 }
      }
    } as any)

    const data = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
    expect((data.breakfast as any[])[0]).toMatchObject({
      calories: 760,
      carbs: 128,
      protein: 26,
      fat: 14
    })
  })

  it('stores zero for nutrients that an added food does not give', async () => {
    const nutrition = baseNutrition()
    vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'n1' },
      body: { action: 'add', mealType: 'lunch', item: { name: 'Tea' } }
    } as any)

    const data = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
    expect((data.lunch as any[])[0]).toMatchObject({ calories: 0, protein: 0, carbs: 0, fat: 0 })
  })

  it.each(['delete', 'update'] as const)(
    'reconciles after persisting a food %s',
    async (action) => {
      const nutrition = baseNutrition()
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const handler = await getHandler()
      await handler({
        params: { id: 'n1' },
        body:
          action === 'delete'
            ? { action, mealType: 'breakfast', itemId: 'item-1' }
            : {
                action,
                mealType: 'breakfast',
                item: {
                  ...nutrition.breakfast[0],
                  logged_at: '2026-07-21T15:00:00Z'
                }
              }
      } as any)
      const data = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      expect(data.breakfast).toEqual(
        action === 'delete'
          ? []
          : [expect.objectContaining({ id: 'item-1', logged_at: '2026-07-21T15:00:00Z' })]
      )
      expect(nutritionPlanService.reconcileLoggedMealsForDate).toHaveBeenCalledWith(
        'user-1',
        nutrition.date
      )
      expect(
        vi.mocked(nutritionRepository.updateWithVersionCheck).mock.invocationCallOrder[0]
      ).toBeLessThan(
        vi.mocked(nutritionPlanService.reconcileLoggedMealsForDate).mock.invocationCallOrder[0]!
      )
    }
  )

  describe('optimistic concurrency', () => {
    it('returns a 409 conflict instead of silently overwriting a concurrent change', async () => {
      const nutrition = baseNutrition()
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(
        CONCURRENT_UPDATE_CONFLICT
      )

      const handler = await getHandler()
      await expect(
        handler({
          params: { id: 'n1' },
          body: {
            action: 'add',
            mealType: 'snacks',
            item: { name: 'Banana', calories: 90, protein: 1, carbs: 23, fat: 0 }
          }
        } as any)
      ).rejects.toMatchObject({ statusCode: 409 })

      // The version check was passed the `updatedAt` that was actually read,
      // proving the check is against the row's real state, not a stale value.
      expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledWith(
        'n1',
        nutrition.updatedAt,
        expect.any(Object)
      )
    })
  })

  it('returns the saved day totals including the water left after deleting a meal', async () => {
    const nutrition = {
      ...baseNutrition(),
      waterMl: 750,
      lunch: baseNutrition().breakfast,
      breakfast: []
    }
    vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
    const handler = await getHandler()
    const result = await handler({
      params: { id: 'n1' },
      body: { action: 'delete', mealType: 'lunch', itemId: 'item-1' }
    } as any)
    expect(result).toMatchObject({ items: [], totals: { waterMl: 350, calories: 0 } })
  })

  it('updates a stored meal type when the item moves to another meal', async () => {
    const nutrition = baseNutrition()
    Object.assign(nutrition.breakfast[0]!, { mealType: 'breakfast' })
    vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'n1' },
      body: { action: 'update', mealType: 'lunch', item: { ...nutrition.breakfast[0] } }
    } as any)

    const written: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
    expect(written.breakfast).toEqual([])
    expect(written.lunch[0].mealType).toBe('lunch')
  })

  describe('an editor that opened an older version', () => {
    const opened = {
      id: 'item-1',
      name: 'Rice',
      calories: 300,
      carbs: 50,
      protein: 5,
      fat: 1,
      logged_at: '2026-07-21T07:00:00.000Z'
    }
    const save = async (day: object, body: object) => {
      const nutrition = { ...baseNutrition(), breakfast: [], ...day }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const handler = await getHandler()
      await handler({ params: { id: 'n1' }, body: { action: 'update', ...body } } as any)
      return vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2] as any
    }
    const corrected = { ...opened, calories: 400, carbs: 65 }
    const retimed = { ...opened, logged_at: '2026-07-21T08:00:00.000Z', absorptionType: 'BALANCED' }
    const sent = { original: { ...opened, meal: 'breakfast' }, originalMealType: 'breakfast' }

    it('changes only the field that was edited', async () => {
      const written = await save(
        { breakfast: [corrected] },
        { mealType: 'breakfast', item: retimed, ...sent }
      )
      expect(written.breakfast[0]).toMatchObject({
        calories: 400,
        carbs: 65,
        logged_at: retimed.logged_at
      })
    })

    it('rejects a second change of the same field', async () => {
      await expect(
        save(
          { breakfast: [corrected] },
          { mealType: 'breakfast', item: { ...opened, calories: 350 }, ...sent }
        )
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })

    it('leaves the item in the meal it was moved to elsewhere', async () => {
      const written = await save(
        { lunch: [opened] },
        { mealType: 'breakfast', item: retimed, ...sent }
      )
      expect(written).not.toHaveProperty('breakfast')
      expect(written.lunch).toEqual([expect.objectContaining({ logged_at: retimed.logged_at })])
    })

    it('rejects a move of an item that was moved elsewhere', async () => {
      await expect(
        save({ lunch: [opened] }, { mealType: 'dinner', item: opened, ...sent })
      ).rejects.toMatchObject({ statusCode: 409 })
    })

    it('saves the whole item for a client that does not send the original', async () => {
      const written = await save(
        { breakfast: [corrected] },
        { mealType: 'breakfast', item: retimed }
      )
      expect(written.breakfast[0]).toMatchObject({ calories: 300, logged_at: retimed.logged_at })
    })
  })

  describe('item identity (action: update)', () => {
    const banana = (id?: string) => ({
      ...(id ? { id } : {}),
      name: 'Banana',
      calories: 100,
      protein: 1,
      carbs: 25,
      fat: 0
    })

    const update = async (lunch: any[], item: any) => {
      const nutrition = { ...baseNutrition(), breakfast: [banana('a')], lunch }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const handler = await getHandler()
      return handler({
        params: { id: 'n1' },
        body: { action: 'update', mealType: 'lunch', item }
      } as any)
    }

    it('moves the item with the supplied id, not a look-alike in the target meal', async () => {
      await update([banana('b')], { ...banana('a'), protein: 2 })

      const data: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      expect(data.breakfast).toEqual([])
      expect(data.lunch).toEqual([
        expect.objectContaining({ id: 'b', protein: 1 }),
        expect.objectContaining({ id: 'a', protein: 2 })
      ])
    })

    it('returns 404 without writing for an unknown id', async () => {
      await expect(update([banana('b')], banana('missing'))).rejects.toMatchObject({
        statusCode: 404
      })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })

    it('matches by name and calories when no id is supplied', async () => {
      await update([banana('b')], { ...banana(), protein: 3 })

      const data: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      expect(data.lunch).toEqual([expect.objectContaining({ id: 'b', protein: 3 })])
    })
  })

  describe('duplicate ids', () => {
    const eggs = { id: 'dup', name: 'Eggs', calories: 100, protein: 10, carbs: 1, fat: 5 }

    const patch = async (meals: Record<string, any[]>, body: any) => {
      const nutrition = { ...baseNutrition(), breakfast: [], ...meals }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const handler = await getHandler()
      return handler({ params: { id: 'n1' }, body } as any)
    }

    it.each(['breakfast', 'lunch'])('rejects adding an id already used in %s', async (meal) => {
      await expect(
        patch({ [meal]: [eggs] }, { action: 'add', mealType: 'breakfast', item: eggs })
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })

    describe('an add that is sent again after its answer was lost (CW-1428)', () => {
      const item = { ...eggs, logged_at: '2026-07-21T08:00:00.000Z' }
      const add = (meals: Record<string, any[]>, body: any = {}) =>
        patch(meals, { action: 'add', mealType: 'breakfast', item, ...body })
      const saved = async () => {
        await add({})
        const data: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
        vi.mocked(nutritionRepository.updateWithVersionCheck).mockClear()
        return JSON.parse(JSON.stringify(data.breakfast))
      }

      it('succeeds without a second entry', async () => {
        const breakfast = await saved()
        await expect(add({ breakfast })).resolves.toMatchObject({ success: true, items: breakfast })
        expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
      })

      it('does not bring back food that was deleted in between (CW-1602)', async () => {
        const breakfast = await saved()
        await patch(
          { breakfast },
          { action: 'delete', mealType: 'breakfast', itemId: breakfast[0].id }
        )
        const { rawJson }: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock
          .calls[0]![2]
        vi.mocked(nutritionRepository.updateWithVersionCheck).mockClear()
        await expect(add({ rawJson } as any)).resolves.toMatchObject({ success: true, items: [] })
        expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
      })

      it('says that the food exists when it was changed in between', async () => {
        const breakfast = await saved()
        await expect(
          add({ breakfast }, { item: { ...item, calories: 500 } })
        ).rejects.toMatchObject({ statusCode: 409, data: { exists: true } })
        expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
      })
    })

    it('takes a time typed for food whose first send left it to the server', async () => {
      const stored = { ...eggs, id: 'e', logged_at: '2026-07-21T08:00:00.000Z' }
      await patch(
        { breakfast: [stored] },
        {
          action: 'update',
          mealType: 'breakfast',
          originalMealType: 'breakfast',
          original: { ...eggs, id: 'e', logged_at: '' },
          item: { ...eggs, id: 'e', logged_at: '2026-07-21T09:00:00.000Z' }
        }
      )
      const data: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      expect(data.breakfast[0].logged_at).toBe('2026-07-21T09:00:00.000Z')
    })

    it('rejects a time for a legacy item that another editor timed since (CW-1460)', async () => {
      await expect(
        patch(
          { breakfast: [{ ...eggs, id: 'e', logged_at: '2026-07-21T08:00:00.000Z' }] },
          {
            action: 'update',
            mealType: 'breakfast',
            originalMealType: 'breakfast',
            original: { ...eggs, id: 'e' },
            item: { ...eggs, id: 'e', logged_at: '2026-07-21T10:00:00.000Z' }
          }
        )
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })

    it('accepts an unused caller-supplied id', async () => {
      await patch(
        { breakfast: [eggs] },
        { action: 'add', mealType: 'breakfast', item: { ...eggs, id: 'new' } }
      )
      expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['delete in the same meal', { breakfast: [eggs, eggs] }, 'delete'],
      ['update in the same meal', { breakfast: [eggs, eggs] }, 'update'],
      ['update across meals', { breakfast: [eggs], lunch: [eggs] }, 'update']
    ])('separates the ids instead of applying an ambiguous %s', async (_label, meals, action) => {
      await expect(
        patch(meals, { action, mealType: 'breakfast', itemId: 'dup', item: eggs })
      ).rejects.toMatchObject({ statusCode: 409, data: { reload: true } })

      expect(nutritionRepository.updateWithVersionCheck).toHaveBeenCalledTimes(1)
      const data: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      const items = [...(data.breakfast || meals.breakfast), ...(data.lunch || [])]
      expect(items.map((i: any) => i.name)).toEqual(['Eggs', 'Eggs'])
      expect(new Set(items.map((i: any) => i.id)).size).toBe(2)
      expect(items[0].id).toBe('dup')
    })

    it('deletes the only match in the named meal when another meal shares the id', async () => {
      await patch(
        { breakfast: [eggs], lunch: [eggs] },
        { action: 'delete', mealType: 'breakfast', itemId: 'dup' }
      )
      const data: any = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]
      expect(data.breakfast).toEqual([])
      expect(data).not.toHaveProperty('lunch')
    })
  })

  describe('beverage edits', () => {
    const water = {
      id: 'w1',
      name: 'Water',
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      amount: 250,
      unit: 'ml',
      water_ml: 250,
      fluidMl: 250,
      hydrationFactor: 1,
      hydrationContributionMl: 250
    }

    const edit = async (changes: Record<string, unknown>, stored: any = water) => {
      const nutrition = { ...baseNutrition(), breakfast: [stored] }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const handler = await getHandler()
      await handler({
        params: { id: 'n1' },
        body: { action: 'update', mealType: 'breakfast', item: { ...stored, ...changes } }
      } as any)
      return vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2] as any
    }

    it('recomputes hydration when the amount changes', async () => {
      const data = await edit({ amount: 500 })
      expect(data.breakfast[0]).toMatchObject({
        water_ml: 500,
        fluidMl: 500,
        hydrationContributionMl: 500
      })
      expect(data.waterMl).toBe(500)
    })

    it('keeps an explicitly changed water_ml', async () => {
      const data = await edit({ amount: 500, water_ml: 400 })
      expect(data.breakfast[0]).toMatchObject({ water_ml: 400, fluidMl: 400 })
      expect(data.waterMl).toBe(400)
    })

    it('leaves hydration alone when only the name or macros change', async () => {
      const data = await edit({ name: 'Spring water', calories: 5 })
      expect(data.breakfast[0]).toMatchObject({ water_ml: 250, fluidMl: 250 })
      expect(data.waterMl).toBe(250)
    })

    it('keeps the volume when the new unit gives none', async () => {
      const data = await edit({ amount: 1, unit: 'cup' })
      expect(data.breakfast[0]).toMatchObject({ water_ml: 250, fluidMl: 250 })
      expect(data.waterMl).toBe(250)
    })

    it('keeps a volume that amount and unit do not describe', async () => {
      const data = await edit({ amount: 2 }, { ...water, amount: 1, unit: 'glass' })
      expect(data.breakfast[0]).toMatchObject({ water_ml: 250, fluidMl: 250 })
      expect(data.waterMl).toBe(250)
    })
  })

  describe('delete', () => {
    const remove = async (body: Record<string, unknown>) => {
      vi.mocked(nutritionRepository.getById).mockResolvedValue(baseNutrition() as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(
        baseNutrition() as any
      )
      const handler = await getHandler()
      return handler({ params: { id: 'n1' }, body: { action: 'delete', ...body } } as any)
    }

    it('removes the item from its meal', async () => {
      await remove({ mealType: 'breakfast', itemId: 'item-1' })

      expect(vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]).toMatchObject(
        { breakfast: [], calories: 0 }
      )
    })

    it('matches an item without an id by name and calories', async () => {
      await remove({ mealType: 'breakfast', item: { name: 'Eggs', calories: 100 } })

      expect(vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2]).toMatchObject(
        { breakfast: [] }
      )
    })

    const gels = (breakfast: any[]) => {
      const day = { ...baseNutrition(), breakfast }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(day as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(day as any)
    }
    const gel = (id: string, time: string) => ({
      id,
      name: 'Gel',
      calories: 100,
      logged_at: `2026-07-21T${time}:00.000Z`
    })
    const removeGel = async (item: Record<string, unknown>) => {
      const handler = await getHandler()
      const result: any = await handler({
        params: { id: 'n1' },
        body: { action: 'delete', mealType: 'breakfast', item }
      } as any)
      return result.items.map((food: any) => food.id)
    }

    it('takes the id inside the item', async () => {
      gels([gel('a', '08:15'), gel('b', '09:00')])

      expect(await removeGel(gel('b', '09:00'))).toEqual(['a'])
    })

    it.each([
      ['the one of the sent time', '2026-07-21T08:15:00.000Z', ['b', 'c']],
      ['else the last logged one', undefined, ['a', 'c']]
    ])('of equal foods without an id removes %s', async (_name, logged_at, left) => {
      gels([gel('a', '08:15'), gel('b', '09:00'), gel('c', '08:40')])

      expect(await removeGel({ name: 'Gel', calories: 100, logged_at })).toEqual(left)
    })

    it('keeps the other serving when a delete without an id is sent again', async () => {
      gels([gel('b', '16:00')])

      await expect(
        removeGel({ name: 'Gel', calories: 100, logged_at: '2026-07-21T09:00:00.000Z' })
      ).rejects.toMatchObject({ statusCode: 404 })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })

    it.each([
      ['another zone', '2026-07-21T10:15:00+02:00'],
      ['whole seconds', '2026-07-21T08:15:00Z'],
      ['minutes only', '2026-07-21T08:15'],
      ['a clock time', '08:15']
    ])('finds the serving of a time written in %s', async (_name, logged_at) => {
      gels([{ ...gel('a', '08:15'), logged_at: '2026-07-21T08:15:00.420Z' }, gel('b', '09:00')])

      expect(await removeGel({ name: 'Gel', calories: 100, logged_at })).toEqual(['b'])
    })

    const atSecond = (id: string, time: string) => ({
      ...gel(id, '08:15'),
      logged_at: `2026-07-21T08:15:${time}Z`
    })

    it.each([
      ['a clock time', '08:15:45'],
      ['a time without an offset', '2026-07-21T08:15:45'],
      ['another zone', '2026-07-21T10:15:45+02:00']
    ])('keeps the seconds of %s, also when sent again', async (_name, logged_at) => {
      gels([atSecond('a', '05.000'), atSecond('b', '45.000')])
      expect(await removeGel({ name: 'Gel', calories: 100, logged_at })).toEqual(['a'])

      gels([atSecond('a', '05.000')])
      await expect(removeGel({ name: 'Gel', calories: 100, logged_at })).rejects.toMatchObject({
        statusCode: 404
      })
    })

    it.each(['08:15', '2026-07-21T08:15:45Z'])(
      'deletes none when "%s" fits two servings',
      async (logged_at) => {
        gels([atSecond('a', '45.200'), atSecond('b', '45.700'), gel('c', '16:00')])

        await expect(removeGel({ name: 'Gel', calories: 100, logged_at })).rejects.toMatchObject({
          statusCode: 404
        })
        expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
      }
    )

    it.each(['08:15', '2026-07-21T08:15:45Z'])(
      'deletes one of two servings of the very same time for "%s"',
      async (logged_at) => {
        gels([atSecond('a', '45.200'), atSecond('b', '45.200'), gel('c', '16:00')])

        expect(await removeGel({ name: 'Gel', calories: 100, logged_at })).toHaveLength(2)
      }
    )

    it('takes a written millisecond of zero as exact', async () => {
      gels([atSecond('a', '45.400')])

      await expect(
        removeGel({ name: 'Gel', calories: 100, logged_at: '2026-07-21T08:15:45.000Z' })
      ).rejects.toMatchObject({ statusCode: 404 })
    })

    it('takes the day of the entry alone as no time', async () => {
      gels([gel('a', '08:15'), gel('b', '09:00')])

      expect(await removeGel({ name: 'Gel', calories: 100, logged_at: '2026-07-21' })).toEqual([
        'a'
      ])
    })

    it.each(['8:15 in the morning', 'morning', '2026-07-20'])(
      'takes the last logged one when the client sends "%s" as its time',
      async (logged_at) => {
        gels([gel('a', '08:15'), gel('b', '09:00')])

        expect(await removeGel({ name: 'Gel', calories: 100, logged_at })).toEqual(['a'])
      }
    )

    it('finds a food that only has its time as its date', async () => {
      const { logged_at: date, ...food } = gel('a', '08:15')
      gels([{ ...food, date }, gel('b', '09:00')])

      expect(await removeGel({ name: 'Gel', calories: 100, logged_at: date })).toEqual(['b'])
    })

    it('fails instead of reporting success when nothing matches', async () => {
      await expect(remove({ mealType: 'lunch', itemId: 'item-1' })).rejects.toMatchObject({
        statusCode: 404
      })
      expect(nutritionRepository.updateWithVersionCheck).not.toHaveBeenCalled()
    })
  })

  it('keeps synced totals without items when an item is deleted (CW-1271)', async () => {
    const nutrition = { ...baseNutrition(), calories: 1600, protein: 100 }
    vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'n1' },
      body: { action: 'delete', mealType: 'breakfast', itemId: 'item-1' }
    } as any)

    const [, , data] = vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]!
    expect(data).toMatchObject({ calories: 1500, protein: 90 })
  })

  describe('changed portion', () => {
    const stored = {
      id: 'item-1',
      name: 'Rice',
      amount: 100,
      unit: 'g',
      calories: 200,
      protein: 4,
      carbs: 30,
      fat: 1,
      fiber: 2
    }

    async function save(body: Record<string, any>) {
      const nutrition = { ...baseNutrition(), breakfast: [stored] }
      vi.mocked(nutritionRepository.getById).mockResolvedValue(nutrition as any)
      vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(nutrition as any)
      const handler = await getHandler()
      await handler({
        params: { id: 'n1' },
        body: { action: 'update', mealType: 'breakfast', ...body }
      } as any)
      return vi.mocked(nutritionRepository.updateWithVersionCheck).mock.calls[0]![2] as any
    }

    it('scales the day when the editor changed only the amount', async () => {
      const data = await save({ item: { ...stored, amount: 200 }, original: stored })

      expect(data.breakfast[0]).toMatchObject({ calories: 400, carbs: 60, fiber: 4 })
      expect(data).toMatchObject({ calories: 400, carbs: 60 })
    })

    it('stores the nutrients the editor showed beside the new amount', async () => {
      const data = await save({
        item: { ...stored, amount: 200, carbs: 60 },
        original: stored,
        nutrientsMatchAmount: true
      })

      expect(data.breakfast[0]).toMatchObject({ amount: 200, calories: 200, carbs: 60, fiber: 4 })
    })

    it('stores an amount and nutrients sent without the opened item as sent', async () => {
      const data = await save({ item: { ...stored, amount: 200, calories: 250 } })

      expect(data.breakfast[0]).toMatchObject({
        amount: 200,
        calories: 250,
        carbs: 30,
        fiber: 2
      })
    })

    it('accepts an empty unit and time as the form sends them back', async () => {
      const data = await save({
        item: { ...stored, unit: null, logged_at: null, calories: 200 },
        original: { ...stored, unit: null, logged_at: null }
      })

      expect(data.breakfast[0]).toMatchObject({ calories: 200, unit: stored.unit })
    })

    it('stores how fast the food that replaces another is absorbed', async () => {
      const item = { ...stored, name: 'Oats', absorptionType: 'FAST' }
      const data = await save({ item, original: item, replaced: true })

      expect(data.breakfast[0].absorptionType).toBe('FAST')
    })

    it('stores a replacement whole, also where it equals the old food', async () => {
      const data = await save({
        item: { ...stored, name: 'Oats', amount: 50, calories: 190 },
        original: stored,
        replaced: true
      })

      expect(data.breakfast[0]).toMatchObject({
        name: 'Oats',
        amount: 50,
        calories: 190,
        carbs: 30,
        fiber: 2
      })
    })
  })

  it('gives food added to a past day the time of its meal', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(baseNutrition() as any)
    vi.mocked(nutritionRepository.updateWithVersionCheck).mockResolvedValue(baseNutrition() as any)
    const handler = await getHandler()

    const result: any = await (handler as any)({
      params: { id: '2026-07-21' },
      body: { action: 'add', mealType: 'lunch', item: { name: 'Rice', logged_at: '' } }
    })

    expect(result.items[0].logged_at).toBe('2026-07-21T12:00:00.000Z')
  })
})

describe('PATCH /api/nutrition/:id/items of water and negative values', () => {
  const send = async (day: any, item: any, action = 'add') => {
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(nutritionRepository.getById).mockResolvedValue(day)
    vi.mocked(nutritionRepository.updateWithVersionCheck)
      .mockReset()
      .mockImplementation(async (_id, _at, data) => ({ ...day, ...data }) as any)
    const handler = await getHandler()
    return handler({ params: { id: 'n1' }, body: { action, mealType: 'breakfast', item } } as any)
  }

  it('adds plain water on top of a synced total, and nothing else', async () => {
    const water = await send(baseNutrition(), { name: 'Water', water_ml: 500 })
    expect((water as any).items[1].addsToSyncedTotal).toBe(true)

    const juice = await send(baseNutrition(), { name: 'Juice', water_ml: 500, calories: 200 })
    expect((juice as any).items[1].addsToSyncedTotal).toBeUndefined()
  })

  it('refuses a negative food, and keeps a stored one editable', async () => {
    await expect(send(baseNutrition(), { name: 'Oops', calories: -200 })).rejects.toMatchObject({
      statusCode: 400
    })
    await expect(
      send(baseNutrition(), { id: 'item-1', name: 'Eggs', water_ml: -100 }, 'update')
    ).rejects.toMatchObject({ statusCode: 400 })

    const day = baseNutrition()
    day.breakfast[0]!.calories = -200
    await expect(
      send(day, { id: 'item-1', name: 'Boiled eggs', calories: -200 }, 'update')
    ).resolves.toMatchObject({ success: true })
  })
})
