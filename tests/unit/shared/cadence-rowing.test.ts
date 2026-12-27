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

it('keeps the steps already doubled on a FIT-first Garmin walk', () => {
  const fit = { type: 'Walk', source: 'fit_file', averageCadence: 35, maxCadence: 40 }
  const averageCadence = workoutCadence(fit, fit.averageCadence)
  expect(averageCadence).toBe(70)
  const stored = { ...fit, source: 'garmin', averageCadence, maxCadence: 80 }
  expect(workoutCadence(stored, averageCadence)).toBe(70)
})

it('keeps a slow walk in steps when the peak reaches 95 spm', () => {
  const walk = { type: 'Walk', averageCadence: 70, maxCadence: 95 }
  expect(workoutCadence(walk, 70)).toBe(70)
  expect(workoutCadence(walk, 95)).toBe(95)
})

it('counts a walking stride peak of 85 consistently with the stream', () => {
  const walk = { type: 'Walk', averageCadence: 55, maxCadence: 85 }
  const stream = [...Array(19).fill(55), 85]
  expect(toCanonicalCadenceStream(stream, walk.type)).toEqual([...Array(19).fill(110), 170])
  expect(workoutCadence(walk, 55)).toBe(110)
  expect(workoutCadence(walk, 85)).toBe(170)
})
