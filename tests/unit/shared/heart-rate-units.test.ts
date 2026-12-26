import { describe, expect, it } from 'vitest'
import { withPlausibleHeartRateUnit } from '../../../shared/heart-rate-units'
import { normalizeStructuredWorkoutForPersistence } from '../../../server/utils/structured-workout-persistence'
import { resolveWorkoutTargeting } from '../../../trigger/utils/workout-targeting'

describe('withPlausibleHeartRateUnit', () => {
  it.each([
    [{ value: 118, units: 'HR' }, 'Warmup', 'bpm'],
    [{ range: { start: 95, end: 118 }, units: 'HR' }, 'Warmup', 'bpm'],
    [{ value: 118, units: 'LTHR' }, 'Rest', 'bpm'],
    [{ value: 145, units: 'LTHR' }, 'Active', 'bpm'],
    [{ value: 118, units: 'LTHR' }, 'Active', 'LTHR'],
    [{ value: 100, units: '%hr' }, 'Active', '%hr'],
    [{ value: 0.7, units: 'HR' }, 'Warmup', 'HR'],
    [{ value: 130, units: 'bpm' }, 'Warmup', 'bpm'],
    [{ value: 2, units: 'hr_zone' }, 'Warmup', 'hr_zone']
  ])('reads %j of a step "%s" in %s', (target, type, units) => {
    expect(withPlausibleHeartRateUnit(target, type)).toEqual({ ...target, units })
  })
})

it('limits a warm-up to the same heart rate when it is saved as a share of the maximum', () => {
  const saved = normalizeStructuredWorkoutForPersistence(
    { steps: [{ type: 'Warmup', durationSeconds: 600, heartRate: { value: 0.8, units: 'HR' } }] },
    {
      ...resolveWorkoutTargeting({ targetFormatPolicy: { heartRate: { mode: 'percentMaxHr' } } }),
      workoutType: 'Run',
      refs: { lthr: 170, maxHr: 190 }
    } as any
  )
  const { heartRate } = saved.steps[0]
  const share = heartRate.range
    ? (heartRate.range.start + heartRate.range.end) / 2
    : heartRate.value
  expect(heartRate.units).toBe('HR')
  expect(Math.round(share * 190)).toBe(119)
})
