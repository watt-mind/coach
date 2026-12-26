import { describe, expect, it } from 'vitest'
import { toCanonicalCadenceStream, workoutCadence } from './cadence'

describe('toCanonicalCadenceStream', () => {
  it('doubles a one-leg run stream, standing samples included', () => {
    expect(toCanonicalCadenceStream([0, 55, 83, 85, 88], 'Run')).toEqual([0, 110, 166, 170, 176])
  })

  it('leaves walk breaks in a stream already in steps per minute', () => {
    const stream = [105, 166, 170, 172]
    expect(toCanonicalCadenceStream(stream, 'Run')).toBe(stream)
  })

  it('leaves rides alone', () => {
    const stream = [60, 85, 90]
    expect(toCanonicalCadenceStream(stream, 'Ride')).toBe(stream)
  })
})

it('keeps long walking breaks when the run reaches 172 steps per minute', () => {
  const samples = [98, 103, 105, 107, 110, 160, 172]
  expect(toCanonicalCadenceStream(samples, 'Run')).toEqual(samples)
})

it('ignores a cadence spike among 3600 stride samples', () => {
  const samples = Array<number>(3600).fill(84)
  samples[900] = 122
  const steps = toCanonicalCadenceStream(samples, 'Run')
  expect(steps[0]).toBe(168)
  expect(steps[900]).toBe(244)
})

it.each([
  ['strava', 84, 122, 168, 244],
  ['intervals', 106, 178, 106, 178],
  ['garmin', 110, 118, 110, 118],
  ['fit_file', 55, 62, 110, 124]
] as const)(
  'uses the same units for %s cadence %i/%i',
  (source, averageCadence, maxCadence, average, maximum) => {
    const workout = { type: 'Run', source, averageCadence, maxCadence }
    expect(workoutCadence(workout, averageCadence)).toBe(average)
    expect(workoutCadence(workout, maxCadence)).toBe(maximum)
  }
)
