import { describe, expect, it } from 'vitest'
import { resolveGoalCurrentValue } from '../../../../server/utils/goal-current-value'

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
})
