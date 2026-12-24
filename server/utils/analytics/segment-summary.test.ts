import { describe, expect, it } from 'vitest'
import { calculateSegmentMetricsFromStreams, findRangeIndices } from './segment-summary'

describe('calculateSegmentMetricsFromStreams', () => {
  it('calculates power and elevation metrics for a selected segment', () => {
    const metrics = calculateSegmentMetricsFromStreams(
      {
        time: [0, 10, 20, 30],
        distance: [0, 100, 200, 300],
        watts: [100, 200, 300, 400],
        altitude: [100, 110, 105, 130]
      },
      1,
      3
    )

    expect(metrics.averageWatts).toBe(300)
    expect(metrics.normalizedPower).toBe(300)
    expect(metrics.distanceMeters).toBe(200)
    expect(metrics.elevationGain).toBe(25)
    expect(metrics.gradientPercent).toBe(10)
    expect(metrics.vam).toBe(4500)
  })

  it('returns unavailable metric values when optional streams are missing', () => {
    const metrics = calculateSegmentMetricsFromStreams(
      {
        time: [0, 10, 20]
      },
      0,
      2
    )

    expect(metrics.averageWatts).toBeNull()
    expect(metrics.normalizedPower).toBeNull()
    expect(metrics.gradientPercent).toBeNull()
    expect(metrics.elevationGain).toBe(0)
    expect(metrics.vam).toBeNull()
  })

  it('leaves heart-rate sensor gaps out of the average', () => {
    const metrics = calculateSegmentMetricsFromStreams(
      { time: [0, 10, 20, 30], heartrate: [150, 0, 0, 150] },
      0,
      3
    )

    expect(metrics.averageHr).toBe(150)
  })
})

describe('findRangeIndices', () => {
  const stream = [0, 10, 20, 50]

  it.each([
    ['wholly after', 60, 70],
    ['wholly before', -20, -10],
    ['in a gap between samples', 30, 40],
    ['reversed', 20, 10]
  ])('finds nothing for a range %s', (_name, start, end) => {
    expect(findRangeIndices(stream, start, end)).toBeNull()
  })

  it('finds nothing in an empty stream', () => {
    expect(findRangeIndices([], 0, 10)).toBeNull()
  })

  it.each([
    [0, 50, 0, 3],
    [10, 20, 1, 2],
    [-5, 15, 0, 1],
    [15, 90, 2, 3]
  ])('resolves %i-%i to samples %i-%i', (start, end, startIdx, endIdx) => {
    expect(findRangeIndices(stream, start, end)).toEqual({ startIdx, endIdx })
  })
})
