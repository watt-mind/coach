import { describe, expect, it } from 'vitest'
import { hasReading, toStreamReadings } from '../../../shared/stream-readings'

describe('toStreamReadings', () => {
  it('leaves a gap where the heart rate sensor sent nothing, without moving the samples', () => {
    expect(toStreamReadings([140, 0, null, 142], 'heartrate')).toEqual([140, null, null, 142])
  })

  it('keeps 0 in the other streams', () => {
    expect(toStreamReadings([200, 0, null], 'watts')).toEqual([200, 0, null])
  })

  it('tells a stream that holds only dropouts from one with a reading', () => {
    expect(hasReading(toStreamReadings([0, 0], 'heartrate'))).toBe(false)
    expect(hasReading(toStreamReadings([0, 0], 'watts'))).toBe(true)
  })
})
