import { describe, expect, it } from 'vitest'
import { isGutTrainingSession } from '../../../../../app/utils/nutrition-timeline'

describe('gut training of a session', () => {
  it.each([
    ['HIGH_CARB', 60, true],
    ['HIGH_CARB_TEST', 90, true],
    ['HIGH_CARB', 0, false],
    ['STANDARD', 90, false],
    [null, 90, false]
  ])('strategy %s with %s g: %s', (fuelingStrategy, carbs, expected) => {
    expect(isGutTrainingSession({ fuelingStrategy }, carbs as number)).toBe(expected)
  })
})
