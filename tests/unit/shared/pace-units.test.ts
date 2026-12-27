import { describe, expect, it } from 'vitest'

import { computeStructuredWorkoutMetrics } from '../../../server/utils/structured-workout-persistence'
import {
  createZoneProfileSnapshot,
  paceTargetToCanonical
} from '../../../shared/structured-workout-contract'
import { paceToMps } from '../../../shared/pace-units'

describe('paceToMps', () => {
  it.each([
    [4, 'm/s', 4],
    ['1,5', 'min/100yd', 1.016],
    ['4,5', 'min/km', 3.704],
    [240, 'm/min', 4],
    [5, '/km', 3.333],
    [5, 'min/km', 3.333],
    [300, '/km', 3.333],
    [300, 's/km', 3.333],
    [300, 'sec/km', 3.333],
    [22, '/km', 0.758],
    [8, '/mi', 3.353],
    [480, 'sec/mile', 3.353],
    [32, 'min/mi', 0.838],
    [2, '/100m', 0.833],
    [100, '/100m', 1],
    [100, 's/100 m', 1],
    [100, '/100yd', 0.914],
    [1.75, '/500m', 4.762]
  ])('%s %s is %d m/s', (value, unit, speed) => {
    expect(paceToMps(value, unit)).toBeCloseTo(speed, 3)
  })

  it.each([
    [12, 'km/h', 3.3333],
    [7.5, 'mph', 3.3528],
    [4.5, 'min per km', 3.7037],
    [4.5, 'min/kilometer', 3.7037]
  ])('reads %d %s, which no share of the threshold is', (value, unit, speed) => {
    expect(paceToMps(value, unit)).toBeCloseTo(speed, 3)
  })

  it.each([
    [5, ''],
    [0.9, 'Pace'],
    [5, '/m'],
    [0, '/km'],
    ['x', '/km']
  ])('does not guess %s %j', (value, unit) => {
    expect(paceToMps(value, unit)).toBeNull()
  })

  it.each([
    [480, 's/mi', 335],
    [8, '/mi', 335],
    [298.3, 'sec/km', 335]
  ])('gives a run its distance from %d %s', (value, units, meters) => {
    const steps = [{ type: 'Active', durationSeconds: 100, pace: { value, units } }]
    const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 4 }
    const metrics = computeStructuredWorkoutMetrics(
      { steps },
      { refs, fallbackOrder: ['pace'], workoutType: 'Run' }
    )
    expect(metrics.distanceMeters).toBe(meters)
    expect(metrics.workIntensity).toBeCloseTo(3.353 / 4, 1)
  })
})

it.each(['km per hour', 'kilometers per hour', 'kilometres per hour'])('reads 18 %s', (unit) => {
  expect(paceToMps(18, unit)).toBe(5)
})

it.each([
  ['%pace', 0.8],
  ['%', 80],
  ['Pace', 80],
  ['threshold_pace', 80],
  ['percentpace', 80]
])('times and rates a kilometre at %s %s of 4 m/s', (units, value) => {
  const steps = [{ distance: 1000, pace: { units, value } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 4 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Run', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ durationSec: 313, tss: 6, workIntensity: 0.83 })
})

it('uses a written time per kilometre in distance and effort estimates', () => {
  const steps = [{ durationSeconds: 600, pace: { value: 5, units: 'min per km' } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 4 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Run', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ distanceMeters: 2000, tss: 12 })
})

it('preserves a legacy running speed stored with the Pace unit', () => {
  const steps = [{ durationSeconds: 600, pace: { value: 3.6, units: 'Pace' } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 4 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Run', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ distanceMeters: 2160, tss: 14 })
})

it.each(['% pace', '% threshold', '%threshold', 'pct', 'percent', '% of threshold', '% CSS'])(
  'reads %s as a threshold share',
  (units) => {
    const pace = { value: 80, units }
    const metrics = computeStructuredWorkoutMetrics(
      { steps: [{ durationSeconds: 3600, pace }] },
      {
        workoutType: 'Run',
        refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 4 },
        fallbackOrder: ['pace']
      }
    )
    expect(metrics).toMatchObject({ distanceMeters: 11520, tss: 64 })
    const snapshot = createZoneProfileSnapshot({ thresholdPace: 4 })
    expect(paceTargetToCanonical(pace, snapshot).target?.rangeMps).toEqual({ min: 3.2, max: 3.2 })
  }
)
