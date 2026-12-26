import { describe, expect, it } from 'vitest'
import { findGoalErrors } from '../../../shared/goal-checks'

describe('weekly limits of a consistency goal', () => {
  it.each([
    ['Workouts', 50, 51, 'workouts'],
    ['TSS', 10_000, 10_001, 'load'],
    ['Hours', 168, 169, 'hours']
  ])('%s: %d is possible, %d is not', (metric, possible, impossible, error) => {
    const check = (targetValue: number) =>
      findGoalErrors({ type: 'CONSISTENCY', metric, title: 'Goal', targetValue }, '2026-12-26')
    expect(check(possible)).toEqual({})
    expect(check(impossible)).toEqual({ targetValue: error })
  })
})
