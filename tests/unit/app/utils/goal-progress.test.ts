import { describe, expect, it } from 'vitest'
import { calculateGoalProgress } from '../../../../app/utils/goal-progress'

describe('calculateGoalProgress', () => {
  it.each([
    ['halfway down', 80, 77.5, 75, 50],
    ['halfway up', 200, 225, 250, 50],
    ['moving away from the target', 80, 83, 75, 0],
    ['past the target', 80, 74, 75, 100],
    ['target already met at the start', 75, 75, 75, 100],
    ['starting from zero', 0, 2, 4, 50],
    ['no current value', 80, null, 75, 0]
  ])('%s', (_label, start, current, target, expected) => {
    expect(calculateGoalProgress(start, current, target)).toBe(expected)
  })
})
