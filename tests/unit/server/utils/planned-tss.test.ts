import { describe, expect, it } from 'vitest'
import { computeStructuredWorkoutMetrics } from '../../../../server/utils/structured-workout-persistence'
import { plannedTss } from '../../../../server/utils/planned-tss'

describe('plannedTss', () => {
  it('keeps a planned load, zero included, and estimates a missing one', () => {
    expect(plannedTss({ tss: 0, durationSec: 3600, type: 'Ride' })).toBe(0)
    expect(plannedTss({ tss: 80, durationSec: 3600, type: 'Ride' })).toBe(80)
    expect(plannedTss({ tss: null, durationSec: 5400, type: 'Ride' })).toBe(75)
  })

  it('counts nothing for a rest day or a session without a duration', () => {
    expect(plannedTss({ tss: null, durationSec: 3600, type: 'Rest' })).toBe(0)
    expect(plannedTss({ tss: null, durationSec: null, type: 'Ride' })).toBe(0)
  })
})

it.each(['Gym', 'WeightTraining', 'Strength Training'])(
  'uses the strength session estimate for a planned %s without a load',
  (type) => {
    expect(plannedTss({ type, durationSec: 5400 })).toBe(60)
    expect(plannedTss({ type, durationSec: 5400, tss: 0 })).toBe(0)
  }
)

it.each(['Hike', 'Walking', 'Walk'])('uses walking effort for a planned %s', (type) => {
  expect(plannedTss({ type, durationSec: 10800 })).toBe(48)
})

it.each(['Walk', 'Hike', 'Treadmill walk'])(
  'uses the same hourly load with and without %s steps',
  (type) => {
    const load = (step: object) =>
      computeStructuredWorkoutMetrics(
        {
          steps: [{ durationSeconds: 3600, ...step }]
        },
        {
          workoutType: type,
          refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
          fallbackOrder: ['rpe']
        }
      ).tss
    expect(plannedTss({ type, durationSec: 3600 })).toBe(16)
    expect(load({ type: 'Active' })).toBe(16)
    expect(load({ rpe: 6 })).toBe(36)
  }
)
