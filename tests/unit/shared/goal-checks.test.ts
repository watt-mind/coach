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

describe('a saved goal that gets another metric', () => {
  const stored = { type: 'CONSISTENCY', metric: 'TSS', title: 'Goal', targetValue: 300 }

  it('checks the target it keeps against the new limit', () => {
    const hours = { metric: 'Hours', targetValue: 300 }
    expect(findGoalErrors(hours, '2026-12-26', stored)).toEqual({ targetValue: 'hours' })
    // A change that names no target keeps the saved one.
    expect(findGoalErrors({ metric: 'Hours' }, '2026-12-26', stored)).toEqual({
      targetValue: 'hours'
    })
  })

  it('accepts an emptied or a new target', () => {
    for (const targetValue of [null, 10]) {
      expect(findGoalErrors({ metric: 'Hours', targetValue }, '2026-12-26', stored)).toEqual({})
    }
  })

  it('leaves an old value alone while the metric stays', () => {
    const old = { ...stored, targetValue: 20_000 }
    expect(findGoalErrors({ targetValue: 20_000 }, '2026-12-26', old)).toEqual({})
  })
})

it('reads a cleared metric as cleared, not as the saved one', () => {
  const stored = { type: 'PERFORMANCE', metric: 'FTP', title: 'Goal', targetValue: 400 }
  const change = { type: 'BODY_COMPOSITION', metric: null }
  expect(findGoalErrors(change, '2026-12-26', stored)).toEqual({ targetValue: 'weight' })
})
