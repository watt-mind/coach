import { describe, expect, it } from 'vitest'
import { formatCadenceWithUnit, toCanonicalCadence, toCanonicalCadenceStream } from './cadence'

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

describe('cadence of swims and Garmin runs (CW-1435)', () => {
  it('labels a swim in strokes per minute', () => {
    expect(formatCadenceWithUnit(32, 'Swim')).toBe('32 spm')
  })

  it('does not double the steps of a walk-heavy Garmin run', () => {
    expect(toCanonicalCadence(110, true, 'garmin')).toBe(110)
    expect(toCanonicalCadence(83, true, 'garmin')).toBe(166)
    expect(toCanonicalCadence(110, true, 'strava')).toBe(220)
  })
})
