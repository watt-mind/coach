import { describe, expect, it } from 'vitest'
import { formatCadenceWithUnit, toCanonicalCadenceStream, workoutCadence } from './cadence'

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
describe('cadence of swims and Garmin runs (CW-1435)', () => {
  it('labels a swim in strokes per minute', () => {
    expect(formatCadenceWithUnit(32, 'Swim')).toBe('32 spm')
  })

  it('does not double the steps of a walk-heavy Garmin run', () => {
    const run = (source: string, averageCadence: number, maxCadence?: number) => ({
      type: 'Run',
      source,
      averageCadence,
      maxCadence
    })
    expect(workoutCadence(run('garmin', 110), 110)).toBe(110)
    expect(workoutCadence(run('garmin', 95, 170), 95)).toBe(95)
    expect(workoutCadence(run('strava', 110), 110)).toBe(220)
  })

  it('doubles a run that was made from its Garmin file alone, which counts one foot', () => {
    const run = { type: 'Run', source: 'garmin', averageCadence: 83, maxCadence: 96 }
    expect(workoutCadence(run, 83)).toBe(166)
    expect(workoutCadence(run, 96)).toBe(192)
  })

  it('doubles a maximum from the file next to a summary that counts both feet', () => {
    const run = { type: 'Run', source: 'garmin', averageCadence: 112, maxCadence: 98 }
    expect(workoutCadence(run, 112)).toBe(112)
    expect(workoutCadence(run, 98)).toBe(196)
  })
})

it('keeps wheelchair pushes in their original units on a wheelchair push run', () => {
  const type = 'WheelchairPushRun'
  expect(workoutCadence({ type, averageCadence: 68 }, 68)).toBe(68)
  expect(toCanonicalCadenceStream([66, 70], type)).toEqual([66, 70])
})
