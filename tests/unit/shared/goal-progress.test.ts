import { describe, expect, it } from 'vitest'
import { calculateGoalProgress, getGoalProgress } from '../../../shared/goal-progress'

describe('calculateGoalProgress', () => {
  it.each([
    ['halfway down', 80, 77.5, 75, 50],
    ['halfway up', 200, 225, 250, 50],
    ['moving away from the target', 80, 83, 75, 0],
    ['still below a weekly load target', 0, 499, 500, 99],
    ['still above a weight target', 95, 70.1, 70, 99],
    ['exactly at the target', 95, 70, 70, 100],
    ['past the target', 80, 74, 75, 100],
    ['no way to go', 75, 75, 75, null],
    ['starting from zero', 0, 2, 4, 50],
    ['past the target of a gain', 60, 65, 64, 100],
    ['no current value', 80, null, 75, null]
  ])('%s', (_label, start, current, target, expected) => {
    expect(calculateGoalProgress(start, current, target)).toBe(expected)
  })
})

it('starts every week of a weekly commitment from zero', () => {
  const goal = { type: 'CONSISTENCY', metric: 'Workouts', startValue: 1, targetValue: 3 }
  expect(getGoalProgress({ ...goal, currentValue: 3 })).toBe(100)
  expect(getGoalProgress({ ...goal, currentValue: 1 })).toBe(33)
})
