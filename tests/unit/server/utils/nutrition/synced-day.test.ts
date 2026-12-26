import { describe, expect, it } from 'vitest'
import {
  mergeYazioNutritionWithExisting,
  normalizeYazioData
} from '../../../../../server/utils/yazio'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
import { recalculateTotalsAfterItemChange } from '../../../../../server/utils/nutrition/totals'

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

describe('uploaded day totals and a sync', () => {
  const upload = { calories: 1600, carbs: 200, protein: 100, fat: 44 }

  it('survive a day with water only, before and after it', () => {
    const first = mergeYazioNutritionWithExisting(yazioDay(750), upload)
    expect(first).toMatchObject({ ...upload, waterMl: 750 })
    expect(mergeYazioNutritionWithExisting(yazioDay(900), first)).toMatchObject(upload)

    const uploadedLater = { ...yazioDay(750), ...upload }
    expect(mergeYazioNutritionWithExisting(yazioDay(750), uploadedLater)).toMatchObject(upload)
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
  })
})

describe('an imported food replaced by another one', () => {
  const banana = { name: 'Banana', calories: 90, carbs: 23, amount: 1, unit: 'piece' }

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

describe('an uploaded total below the synced food', () => {
  const rice: [string, number] = ['Rice', 500]
  const stew: [string, number] = ['Stew', 1300]
  const sync = (stored: any, ...foods: Array<[string, number]>) =>
    mergeYazioNutritionWithExisting(yazioDay(0, foods), stored)
  const grown = () => sync(sync({ calories: 1600 }, rice), rice, stew)

  it('is the floor again when that food goes (CW-1460)', () => {
    const more = grown()
    expect(more.calories).toBe(1800)
    const less = sync(more, rice)
    expect(less.calories).toBe(1600)
    expect(sync(less, rice).calories).toBe(1600)
  })

  it('moves with food logged and removed here', () => {
    const more = grown()
    const bar = { name: 'Bar', calories: 300, source: 'ai' }
    const logged = {
      ...more,
      snacks: [bar],
      ...recalculateTotalsAfterItemChange(more, { snacks: [bar] })
    }
    const again = sync(logged, rice, stew)
    expect(again.calories).toBe(2100)
    expect(sync(again, rice).calories).toBe(1900)
    const removed = {
      ...again,
      ...recalculateTotalsAfterItemChange(again, { snacks: [] }),
      snacks: null
    }
    expect(sync(removed, rice).calories).toBe(1600)
  })

  it('gives way to a total that was written since', () => {
    expect(sync({ ...grown(), calories: 1700 }, rice).calories).toBe(500)
  })
})
