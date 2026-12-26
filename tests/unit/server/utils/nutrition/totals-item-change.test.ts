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
