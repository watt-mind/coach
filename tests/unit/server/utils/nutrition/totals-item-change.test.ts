import { describe, expect, it } from 'vitest'
import { recalculateTotalsAfterItemChange } from '../../../../../server/utils/nutrition/totals'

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
