import { describe, expect, it } from 'vitest'
import { mealIngredientQuantity, mealShare, parseQuantity } from '../../../shared/meal-share'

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

describe('parseQuantity', () => {
  it.each([
    ['1/2', 0.5],
    ['1 1/2', 1.5],
    ['1½', 1.5],
    ['80', 80],
    ['1,5', 1.5],
    ['1.000', 1],
    [0.04, 0.04],
    ['1/0', null],
    ['two', null],
    ['', null],
    [null, null]
  ])('reads %s', (value, expected) => {
    expect(parseQuantity(value)).toBe(expected)
  })

  it('reads a comma between thousands of a small unit', () => {
    expect(parseQuantity('1,000', 'g')).toBe(1000)
    expect(parseQuantity('1,250', 'l')).toBe(1.25)
  })

  it('reads a dot between thousands of a small unit (CW-1460)', () => {
    expect(parseQuantity('1.000', 'g')).toBe(1000)
    const half = { allocation: { ratio: 0.5 } }
    expect(mealIngredientQuantity(half, { quantity: '1.000', unit: 'g' })).toBe(500)
  })

  it('takes a share of a fraction without losing small amounts', () => {
    const tenth = { allocation: { ratio: 0.1 } }
    expect(mealIngredientQuantity(tenth, { quantity: '1/2' })).toBe(0.05)
  })
})
