import { describe, expect, it } from 'vitest'
import {
  recalculateNutritionTotals,
  recalculateTotalsAfterItemChange
} from '../../../../../server/utils/nutrition/totals'

const food = { id: 'a', name: 'Rice', calories: 200, carbs: 45, protein: 4, fat: 1 }

describe('recalculateTotalsAfterItemChange', () => {
  // Synced totals without items behind them
  const synced = { calories: 1500, carbs: 180, protein: 90, fat: 50, waterMl: 1200 }

  it('keeps what a stored total holds beyond its items', () => {
    const totals = recalculateTotalsAfterItemChange(synced, { lunch: [food] })

    expect(totals).toMatchObject({ calories: 1700, carbs: 225, protein: 94, fat: 51 })
    // 1200 synced plus the meal-linked water of the new meal
    expect(totals.waterMl).toBe(1600)
  })

  it('lowers the total when an item is edited or deleted', () => {
    const stored = { calories: 1700, carbs: 225, protein: 94, fat: 51, lunch: [food] }

    expect(
      recalculateTotalsAfterItemChange(stored, { lunch: [{ ...food, calories: 150 }] }).calories
    ).toBe(1650)
    expect(recalculateTotalsAfterItemChange(stored, { lunch: [] })).toMatchObject({
      calories: 1500,
      carbs: 180
    })
  })
})

it('returns to zero when the only item had a fraction of a calorie', () => {
  const item = { ...food, calories: 100.5 }
  const added = recalculateTotalsAfterItemChange({}, { lunch: [item] })
  expect(added.calories).toBe(101)
  expect(
    recalculateTotalsAfterItemChange({ ...added, lunch: [item] }, { lunch: [] }).calories
  ).toBe(0)
})

describe('water next to imported meals', () => {
  const meal = (id: string) => [{ ...food, id, source: 'yazio' }]
  const day = { breakfast: meal('b'), lunch: meal('l'), dinner: meal('d') }
  const drink = { id: 'w', name: 'Water', entryType: 'HYDRATION', water_ml: 250 }

  it.each([
    [null, 250, 0],
    [750, 1000, 750]
  ])('adds and removes only the drink itself (synced %s)', (waterMl, withDrink, without) => {
    const added = recalculateTotalsAfterItemChange({ ...day, waterMl }, { snacks: [drink] })
    expect(added.waterMl).toBe(withDrink)

    const stored = { ...day, snacks: [drink], waterMl: added.waterMl }
    expect(recalculateTotalsAfterItemChange(stored, { snacks: [] }).waterMl).toBe(without)
  })
})

it.each([
  [{ name: 'Water', amount: 2, unit: 'cup' }, 480],
  [{ name: 'Milk', quantity: '1 glass' }, 250],
  // Rice is measured in cups too: only the assumed water of a meal
  [{ name: 'Rice', amount: 2, unit: 'cup' }, 400]
])('counts containers of a drink by their volume: %o', (item, waterMl) => {
  expect(recalculateNutritionTotals({ snacks: [item] }).waterMl).toBe(waterMl)
})

describe('meal-linked water (CW-1391)', () => {
  const water = { id: 'w', name: 'Water', entryType: 'HYDRATION', water_ml: 250 }

  it('adds a drink logged on its own to what a snack already counts', () => {
    expect(recalculateNutritionTotals({ snacks: [food] }).waterMl).toBe(400)
    expect(recalculateNutritionTotals({ snacks: [food, water] }).waterMl).toBe(650)
  })

  it('assumes no water for drinks alone', () => {
    expect(recalculateNutritionTotals({ snacks: [water] }).waterMl).toBe(250)
  })

  it.each([
    [300, 400],
    [700, 700]
  ])('lets a drink of %i ml take the place of the assumed water', (amount, total) => {
    const juice = { name: 'Juice', amount, unit: 'ml', calories: 120 }
    expect(recalculateNutritionTotals({ lunch: [food, juice] }).waterMl).toBe(total)

    const withLunch = { ...water, water_ml: amount, withMeal: 'lunch' }
    expect(recalculateNutritionTotals({ lunch: [food], snacks: [withLunch] }).waterMl).toBe(total)
    expect(recalculateNutritionTotals({ snacks: [withLunch] }).waterMl).toBe(amount)
  })
})

describe('removing what was within the synced water', () => {
  const rawJson = { summary: { water_intake: 1500 } }
  const drink = { id: 'w', name: 'Water', entryType: 'HYDRATION', water_ml: 250 }

  it.each([
    ['food', { lunch: [food] }, { lunch: [] }],
    ['a drink', { snacks: [drink] }, { snacks: [] }]
  ])('keeps the synced water without %s', (_, meals, changes) => {
    const stored = { ...meals, rawJson, waterMl: 1500 }
    expect(recalculateTotalsAfterItemChange(stored, changes).waterMl).toBe(1500)
  })

  it('takes away what came on top of it, and leaves a lower total alone', () => {
    const added = { ...drink, addsToSyncedTotal: true }
    const stored = { snacks: [added], rawJson, waterMl: 1750 }
    expect(recalculateTotalsAfterItemChange(stored, { snacks: [] }).waterMl).toBe(1500)
    expect(
      recalculateTotalsAfterItemChange({ ...stored, waterMl: 250 }, { snacks: [] }).waterMl
    ).toBe(0)
  })
})
