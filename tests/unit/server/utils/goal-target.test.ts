import { describe, expect, it } from 'vitest'
import { describeGoalProgress, describeGoalTarget } from '../../../../server/utils/goal-target'

describe('describeGoalTarget (CW-1428)', () => {
  const commitment = { type: 'CONSISTENCY', metric: 'Workouts', targetValue: 3 }

  it.each([
    [commitment, 'Weekly commitment: 3 workouts.'],
    [{ ...commitment, metric: 'Hours' }, 'Weekly commitment: 3 hours of training.'],
    [{ ...commitment, metric: null }, 'Weekly commitment: 3 (no unit chosen).'],
    [{ ...commitment, metric: 'sessions_per_month' }, 'Commitment: 3 sessions_per_month.'],
    [{ ...commitment, targetValue: null }, ''],
    [
      { type: 'PERFORMANCE', metric: 'FTP (Watts)', targetValue: 280, currentValue: 200 },
      'Target: FTP (Watts) = 280'
    ],
    [{ type: 'BODY_COMPOSITION', targetValue: 70.30682 }, 'Target: weight_kg = 70.31']
  ])('describes %j', (goal, text) => {
    expect(describeGoalTarget(goal)).toBe(text)
  })

  it('takes the current value of an FTP goal from the profile', () => {
    const goal = { type: 'PERFORMANCE', metric: 'FTP (Watts)', targetValue: 280, currentValue: 200 }
    expect(describeGoalTarget(goal, { profile: { ftp: 250 } })).toContain('(Current: 250)')
  })

  it('gives the AI the progress that the goal card shows', () => {
    const week = { hours: 4, workouts: 0, tss: 200 }
    const weight = { type: 'BODY_COMPOSITION', startValue: 80, targetValue: 76 }
    expect(describeGoalProgress(weight, { weight: 75 })).toBe(
      ' (Current: 75, Start: 80, Progress: 100%)'
    )
    expect(describeGoalProgress(commitment, { week })).toBe(
      ' (Completed this week since Monday: 0, Progress: 0%)'
    )
    expect(describeGoalProgress({ ...commitment, currentValue: 1 }, {})).toBe('')
  })

  it('states a limit only when the available days do not allow the commitment', () => {
    const daysOff = [1, 2, 3, 4, 5].map(() => ({ slots: [], morning: false }))
    const free = { slots: [{ startTime: '07:00', duration: 60 }] }
    expect(describeGoalTarget(commitment, { availability: [...daysOff, free] })).toContain(
      'only 2 days a week'
    )
    expect(describeGoalTarget(commitment, { availability: [] })).not.toContain('only')
  })
})
