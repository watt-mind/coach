import { expect, it } from 'vitest'
import {
  formatCadenceWithUnit,
  getLapCadenceScale,
  toCanonicalCadenceStream,
  workoutCadence
} from '../../../shared/cadence'

it('counts rowing in strokes per minute', () => {
  for (const type of ['Rowing', 'VirtualRow', 'Indoor Rowing']) {
    expect(formatCadenceWithUnit(28, type)).toBe('28 spm')
  }
  expect(formatCadenceWithUnit(28, 'Ride')).toBe('28 rpm')
})

it.each(['Walk', 'Walking', 'Hike', 'Hiking', 'Nordic Walking'])(
  'labels %s cadence in steps per minute',
  (type) => {
    expect(formatCadenceWithUnit(108, type)).toBe('108 spm')
  }
)

it.each(['Walk', 'Hike', 'Treadmill walk'])(
  'recognizes single-leg and step recordings for %s',
  (type) => {
    for (const [averageCadence, expected] of [
      [55, 110],
      [108, 108]
    ] as const) {
      const value = workoutCadence({ type, averageCadence }, averageCadence)
      expect(formatCadenceWithUnit(value, type)).toBe(`${expected} spm`)
      expect(toCanonicalCadenceStream([0, averageCadence], type)).toEqual([0, expected])
      expect(getLapCadenceScale(null, [averageCadence], type) * averageCadence).toBe(expected)
    }
  }
)
