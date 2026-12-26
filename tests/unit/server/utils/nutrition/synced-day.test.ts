import { describe, expect, it } from 'vitest'
import {
  mergeFitbitNutritionWithExisting,
  normalizeFitbitNutrition
} from '../../../../../server/utils/fitbit'
import {
  mergeYazioNutritionWithExisting,
  normalizeYazioData
} from '../../../../../server/utils/yazio'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'

const DAY = '2026-07-21'
const nutrients = (kcal: number, carb = 0) => ({ 'energy.energy': kcal, 'nutrient.carb': carb })

const yazioDay = (water: number, foods: Array<[string, number]> = []) =>
  normalizeYazioData(
    {
      water_intake: water,
      meals: { lunch: { nutrients: nutrients(foods.reduce((sum, [, kcal]) => sum + kcal, 0)) } }
    },
    {
      products: [],
      recipe_portions: [],
      simple_products: foods.map(([name, kcal]) => ({
        id: name,
        name,
        date: `${DAY} 12:00:00`,
        type: 'simple_product',
        daytime: 'lunch' as const,
        nutrients: nutrients(kcal)
      }))
    },
    'u1',
    DAY
  )

const fitbitDay = (foods: Array<[number, string, number, number]>, summary: any = {}) =>
  normalizeFitbitNutrition(
    {
      foods: foods.map(([logId, name, calories, carbs]) => ({
        logId,
        loggedFood: { name, mealTypeId: 1, amount: 1, unit: { name: 'slice' } },
        nutritionalValues: { calories, carbs }
      })),
      summary
    } as any,
    null,
    null,
    'u1',
    DAY
  )

describe('uploaded day totals and a sync', () => {
  const upload = { calories: 1600, carbs: 200, protein: 100, fat: 44 }

  it('survive a day with water only, before and after it', () => {
    const first = mergeYazioNutritionWithExisting(yazioDay(750), upload)
    expect(first).toMatchObject({ ...upload, waterMl: 750 })
    expect(mergeYazioNutritionWithExisting(yazioDay(900), first)).toMatchObject(upload)

    const uploadedLater = { ...yazioDay(750), ...upload }
    expect(mergeYazioNutritionWithExisting(yazioDay(750), uploadedLater)).toMatchObject(upload)

    const fitbit = mergeFitbitNutritionWithExisting(fitbitDay([], { calories: 0 }), upload)
    expect(mergeFitbitNutritionWithExisting(fitbitDay([], { calories: 0 }), fitbit)).toMatchObject(
      upload
    )
  })

  it('are a floor for synced food, which may be the same', () => {
    const first = mergeYazioNutritionWithExisting(yazioDay(0, [['Rice', 500]]), upload)
    expect(first.calories).toBe(1600)
    const more = yazioDay(0, [
      ['Rice', 500],
      ['Stew', 1300]
    ])
    expect(mergeYazioNutritionWithExisting(more, first).calories).toBe(1800)
  })

  it('are not made up from food that was deleted at the provider', () => {
    const synced = yazioDay(0, [
      ['Rice', 500],
      ['Stew', 700]
    ])
    expect(mergeYazioNutritionWithExisting(yazioDay(0, [['Rice', 500]]), synced).calories).toBe(500)

    // Fitbit's day figure is above its foods here
    const fitbit = fitbitDay([[1, 'Toast', 100, 20]], { calories: 400 })
    expect(mergeFitbitNutritionWithExisting(fitbitDay([]), fitbit).calories ?? 0).toBe(0)
  })
})

describe('an imported food replaced by another one', () => {
  const banana = { name: 'Banana', calories: 90, carbs: 23, amount: 1, unit: 'piece' }

  it('stays replaced when Fitbit syncs the old food again', () => {
    const synced = fitbitDay(
      [
        [1, 'Toast', 150, 30],
        [2, 'Egg', 80, 1]
      ],
      { calories: 230, carbs: 31 }
    )
    const [toast, egg] = synced.breakfast!
    const stored = {
      ...synced,
      calories: 170,
      carbs: 24,
      breakfast: [egg, applyItemEdit(toast, banana, { replaced: true })]
    }

    const first = mergeFitbitNutritionWithExisting(synced, stored)
    const second = mergeFitbitNutritionWithExisting(synced, first)
    expect(second.breakfast.map((item: any) => item.name).sort()).toEqual(['Banana', 'Egg'])
    expect(second).toMatchObject({ calories: 170, carbs: 24 })
    expect(second.breakfast.find((item: any) => item.name === 'Banana')).not.toHaveProperty(
      'product_name'
    )
  })

  it('stays replaced when Yazio syncs, also after the old food was deleted there', () => {
    const synced = yazioDay(0, [['Toast', 150]])
    const stored = {
      ...synced,
      calories: 90,
      lunch: [applyItemEdit(synced.lunch![0], banana, { replaced: true })]
    }

    const again = mergeYazioNutritionWithExisting(synced, stored)
    expect(again).toMatchObject({ calories: 90, lunch: [{ name: 'Banana' }] })
    expect(again.lunch).toHaveLength(1)
    expect(mergeYazioNutritionWithExisting(yazioDay(0), again)).toMatchObject({
      calories: 90,
      lunch: [{ name: 'Banana' }]
    })
  })
})

it('keeps quick-added water as it is next to imported meals without water', () => {
  const synced = yazioDay(0, [['Rice', 500]])
  const water = { name: 'Water', entryType: 'HYDRATION', water_ml: 250, addsToSyncedTotal: true }
  expect(mergeYazioNutritionWithExisting(synced, { ...synced, snacks: [water] }).waterMl).toBe(250)
})

it('names a simple Yazio product like other food', () => {
  expect(yazioDay(0, [['Banana', 90]]).lunch![0]).toMatchObject({ name: 'Banana' })
})

it('adds up the foods where the Fitbit summary has no figure', () => {
  const foods: Array<[number, string, number, number]> = [[1, 'Oats', 350, 60]]
  expect(fitbitDay(foods)).toMatchObject({ calories: 350, carbs: 60, protein: null })
  expect(fitbitDay(foods, { calories: 400 })).toMatchObject({ calories: 400, carbs: 60 })
})
