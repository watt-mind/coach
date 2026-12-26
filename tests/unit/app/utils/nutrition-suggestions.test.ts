import { describe, expect, it } from 'vitest'
import messages from '../../../../app/i18n/en/nutrition.json'
import {
  DIETARY_CONSTRAINT_VALUES,
  namesExcludedFood
} from '../../../../server/utils/nutrition/dietary-constraints'
import { fuelingSuggestionKey } from '../../../../app/utils/nutrition-suggestions'

const fuelingSuggestionText = (...args: Parameters<typeof fuelingSuggestionKey>) =>
  (messages as unknown as Record<string, string>)[fuelingSuggestionKey(...args)]

const NO_RESTRICTIONS = {
  dietaryProfile: [],
  foodAllergies: [],
  foodIntolerances: [],
  lifestyleExclusions: []
}

describe('fuelingSuggestionText', () => {
  it('names foods for an athlete with no restrictions', () => {
    expect(fuelingSuggestionText(100, NO_RESTRICTIONS)).toContain('bagel')
    expect(fuelingSuggestionText(50, NO_RESTRICTIONS)).toContain('oatmeal')
    expect(fuelingSuggestionText(10, NO_RESTRICTIONS)).toContain('energy gel')
  })

  it('keeps the original carb thresholds', () => {
    expect(fuelingSuggestionText(81, NO_RESTRICTIONS)).toContain('bagel')
    expect(fuelingSuggestionText(80, NO_RESTRICTIONS)).toContain('oatmeal')
    expect(fuelingSuggestionText(41, NO_RESTRICTIONS)).toContain('oatmeal')
    expect(fuelingSuggestionText(40, NO_RESTRICTIONS)).toContain('energy gel')
  })

  it('does not name a bagel to a coeliac', () => {
    const text = fuelingSuggestionText(100, {
      ...NO_RESTRICTIONS,
      dietaryProfile: ['GLUTEN_FREE']
    })

    expect(text).not.toContain('bagel')
    expect(text).toContain('fast carbs')
  })

  it('does not name a bagel to someone allergic to wheat', () => {
    expect(
      fuelingSuggestionText(100, { ...NO_RESTRICTIONS, foodAllergies: ['WHEAT'] })
    ).not.toContain('bagel')
  })

  it('does not name honey to a vegan', () => {
    const text = fuelingSuggestionText(50, { ...NO_RESTRICTIONS, dietaryProfile: ['VEGAN'] })

    expect(text).not.toContain('honey')
    expect(text).toContain('Some fueling needed')
  })

  it('honours an intolerance', () => {
    expect(
      fuelingSuggestionText(10, { ...NO_RESTRICTIONS, foodIntolerances: ['FRUCTOSE'] })
    ).not.toContain('fruit')
  })

  it('honours a lifestyle exclusion', () => {
    expect(
      fuelingSuggestionText(10, { ...NO_RESTRICTIONS, lifestyleExclusions: ['NO_PROCESSED_FOODS'] })
    ).not.toContain('energy gel')
  })

  it('stays generic when the constraints are not known', () => {
    // Absent settings are not evidence that a food is safe.
    expect(fuelingSuggestionText(100, null)).not.toContain('bagel')
    expect(fuelingSuggestionText(100, undefined as any)).not.toContain('bagel')
  })

  it('matches constraints case-insensitively and ignores surrounding space', () => {
    expect(
      fuelingSuggestionText(100, { ...NO_RESTRICTIONS, dietaryProfile: [' gluten_free '] })
    ).not.toContain('bagel')
  })

  it('leaves an unrelated constraint alone', () => {
    expect(
      fuelingSuggestionText(100, { ...NO_RESTRICTIONS, foodAllergies: ['SHELLFISH'] })
    ).toContain('bagel')
  })

  it.each([100, 50, 10])('names no food that the meal rules exclude, at %s g', (carbs) => {
    const named = fuelingSuggestionText(carbs, NO_RESTRICTIONS)
    const excluding = DIETARY_CONSTRAINT_VALUES.filter((value) =>
      namesExcludedFood([named], [value])
    )

    expect(excluding).not.toEqual([])
    for (const value of excluding) {
      expect(
        fuelingSuggestionText(carbs, { ...NO_RESTRICTIONS, dietaryProfile: [value] })
      ).not.toBe(named)
    }
  })

  it('does not name oatmeal with honey on a low-FODMAP diet', () => {
    expect(
      fuelingSuggestionText(50, { ...NO_RESTRICTIONS, dietaryProfile: ['LOW_FODMAP'] })
    ).not.toContain('honey')
  })

  it('honours a food the athlete typed', () => {
    const text = (food: string) =>
      fuelingSuggestionText(100, { ...NO_RESTRICTIONS, foodAllergies: [food] })
    expect(text('Bananas')).not.toContain('banana')
    expect(text('Kiwi')).toContain('banana')
  })
})
