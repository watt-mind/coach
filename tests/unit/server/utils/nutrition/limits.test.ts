import { describe, expect, it } from 'vitest'
import {
  assertPlausibleDay,
  assertPlausibleFood
} from '../../../../../server/utils/nutrition/limits'

describe('meal limits', () => {
  it('refuses figures nobody eats', () => {
    expect(() => assertPlausibleFood({ calories: 999999 })).toThrow('20,000 kcal')
    expect(() => assertPlausibleFood({ protein: 99999 })).toThrow('5,000 g')
    expect(() => assertPlausibleDay({ calories: 999999 })).toThrow('50,000 kcal')
    expect(() => assertPlausibleDay({ carbs: 99999 })).toThrow('10,000 g')
  })

  it('accepts a big meal', () => {
    expect(() => assertPlausibleFood({ calories: 6000, carbs: 800 })).not.toThrow()
  })

  it('lets a stored value above the limit be kept or lowered, not raised', () => {
    const stored = { calories: 30000 }
    expect(() => assertPlausibleFood({ calories: 30000 }, stored)).not.toThrow()
    expect(() => assertPlausibleFood({ calories: 25000 }, stored)).not.toThrow()
    expect(() => assertPlausibleFood({ calories: 40000 }, stored)).toThrow()
  })
})
