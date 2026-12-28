import { describe, expect, it } from 'vitest'
import {
  findWeightGoal,
  getWeeklyMetric,
  measuresSomethingElse,
  resolveGoalCurrentValue
} from '../../../../shared/goal-current-value'

const profile = { weight: 75, ftp: 250 }
const resolve = (goal: Record<string, unknown>) =>
  resolveGoalCurrentValue({ currentValue: 1, ...goal } as any, profile)

describe('resolveGoalCurrentValue', () => {
  it.each([
    [{ type: 'BODY_COMPOSITION', metric: 'weight_kg', title: 'Lose weight to improve FTP' }, 75],
    [{ type: 'BODY_COMPOSITION', title: 'Lose weight to improve FTP' }, 75],
    [{ type: 'BODY_COMPOSITION', metric: 'body_fat_pct', title: 'Lean out' }, 1],
    [{ type: 'PERFORMANCE', metric: 'FTP (Watts)', title: 'Climb better' }, 250],
    [{ type: 'PERFORMANCE', metric: 'ftp_watts', title: 'Climb better' }, 250],
    [{ type: 'PERFORMANCE', metric: 'VO2 Max', title: 'VO2 work for a higher FTP' }, 1],
    [{ type: 'PERFORMANCE', title: 'Raise my FTP' }, 250],
    [{ type: 'PERFORMANCE', metric: 'watts', title: 'Raise my FTP' }, 250],
    [{ type: 'PERFORMANCE', metric: 'W', title: 'Raise my FTP' }, 250],
    [{ type: 'PERFORMANCE', metric: 'Power (W)', title: 'Raise my FTP' }, 250],
    [{ type: 'PERFORMANCE', metric: 'Power (W)', title: 'Stronger 5 minute efforts' }, 1],
    [{ type: 'BODY_COMPOSITION', metric: 'KG', title: 'Lose 5 kg' }, 75],
    [{ type: 'PERFORMANCE', metric: 'kg', title: 'Deadlift' }, 1],
    [{ type: 'PERFORMANCE', metric: 'body_mass', title: 'Race light' }, 75],
    [{ type: 'PERFORMANCE', metric: 'Bodyweight', title: 'Race light' }, 75],
    [{ type: 'BODY_COMPOSITION', metric: 'waist_cm', title: 'Lean out' }, 1]
  ])('%o is at %d', (goal, expected) => {
    expect(resolve(goal)).toBe(expected)
  })

  it('keeps the stored value when the profile has none', () => {
    expect(resolveGoalCurrentValue({ metric: 'weight_kg', currentValue: 80 }, {})).toBe(80)
  })

  it.each(['COMPLETED', 'ARCHIVED'])('keeps the last value of a goal that is %s', (status) => {
    expect(resolve({ metric: 'ftp', currentValue: 260, status })).toBe(260)
  })

  it('takes a weekly commitment from the week, never from the day it was made', () => {
    const goal = { type: 'CONSISTENCY', metric: 'Workouts', currentValue: 1 }
    const week = { hours: 2.5, workouts: 0, tss: 120 }
    expect(resolveGoalCurrentValue(goal, { week })).toBe(0)
    expect(resolveGoalCurrentValue({ ...goal, metric: 'weekly_hours' }, { week })).toBe(2.5)
    expect(resolveGoalCurrentValue(goal, {})).toBeNull()
  })
})

it('reads only amounts per week as weekly metrics', () => {
  const metric = (name: string, type = 'CONSISTENCY') => getWeeklyMetric({ type, metric: name })
  expect(['Hours', 'workouts_per_week', 'TSS'].map((name) => metric(name))).toEqual([
    'hours',
    'workouts',
    'tss'
  ])
  expect(['sleep_hours', 'workouts_per_month', 'yoga_sessions'].map((n) => metric(n))).toEqual([
    null,
    null,
    null
  ])
  expect(metric('Hours', 'PERFORMANCE')).toBeNull()
})

it('tells another measure from another spelling', () => {
  const vo2 = { type: 'PERFORMANCE', title: 'Engine', metric: 'VO2 Max' }
  const ftp = { ...vo2, metric: 'FTP (Watts)' }
  expect(measuresSomethingElse(vo2, ftp)).toBe(true)
  expect(measuresSomethingElse({ ...ftp, metric: 'ftp_watts' }, ftp)).toBe(false)
  expect(measuresSomethingElse({ ...vo2, metric: null }, ftp)).toBe(false)
  const watts = { ...vo2, metric: 'watts' }
  expect(measuresSomethingElse(watts, { ...watts, title: 'Raise FTP' })).toBe(false)
})

it('takes the target of the weight chart from a weight goal only', () => {
  const body = { type: 'BODY_COMPOSITION', status: 'ACTIVE' }
  const weight = { ...body, metric: 'weight_kg', targetValue: 76 }
  expect(
    findWeightGoal([
      { ...body, metric: 'body_fat', targetValue: 15 },
      { ...weight, targetValue: null },
      { ...weight, status: 'COMPLETED', targetValue: 80 },
      weight
    ])
  ).toBe(weight)
  expect(findWeightGoal([{ ...body, metric: 'body_fat', targetValue: 15 }])).toBeNull()
})
