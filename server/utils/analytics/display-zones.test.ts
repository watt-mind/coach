import { describe, expect, it } from 'vitest'
import { hasReadings } from '../interval-detection'
import { sanitizeFloatStreamArray } from '../repositories/workoutStreamRepository'
import { sampleZoneIndex } from './display-zones'

describe('stored speeds', () => {
  const zones = [
    { name: 'Z1', min: 0, max: 3.2 },
    { name: 'Z2', min: 3.2, max: 3.56 }
  ]

  it('count in no pace zone while standing', () => {
    const [standing, walking, running] = sanitizeFloatStreamArray([0, 1, 3.5])

    expect(sampleZoneIndex(standing, zones, 'pace')).toBe(-1)
    expect(sampleZoneIndex(0, zones, 'pace')).toBe(-1)
    expect(sampleZoneIndex(walking, zones, 'pace')).toBe(0)
    expect(sampleZoneIndex(running, zones, 'pace')).toBe(1)
  })

  it('are no readings when all are 0', () => {
    expect(hasReadings(sanitizeFloatStreamArray([0, 0]))).toBe(false)
    expect(hasReadings(sanitizeFloatStreamArray([0, 2]))).toBe(true)
  })
})
