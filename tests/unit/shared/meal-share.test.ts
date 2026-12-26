import { describe, expect, it } from 'vitest'
import { mealIngredientQuantity, mealShare } from '../../../shared/meal-share'

describe('mealShare', () => {
  it('takes a stored share between 0 and 1 and the whole recipe otherwise', () => {
    expect(mealShare({ allocation: { ratio: 0.4 } })).toBe(0.4)
    for (const ratio of [undefined, null, Number.NaN, -1, 2, '0.5']) {
      expect(mealShare({ allocation: { ratio } })).toBe(1)
    }
    expect(mealShare(null)).toBe(1)
  })
})

describe('mealIngredientQuantity', () => {
  it('gives the meal its part of an amount', () => {
    const half = { allocation: { ratio: 1 / 3 } }
    expect(mealIngredientQuantity(half, { quantity: 100 })).toBe(33.3)
    expect(mealIngredientQuantity(half, { quantity: 'a pinch' })).toBe('a pinch')
    expect(mealIngredientQuantity({}, { quantity: 100 })).toBe(100)
  })
})
