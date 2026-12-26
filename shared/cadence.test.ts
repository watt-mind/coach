import { describe, expect, it } from 'vitest'
import { toCanonicalCadenceStream } from './cadence'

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
