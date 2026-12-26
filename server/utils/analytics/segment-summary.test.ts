import { describe, expect, it, vi } from 'vitest'
import {
  calculateSegmentMetricsFromStreams,
  calculateSegmentSummary,
  findRangeIndices
} from './segment-summary'
import { computePowerCurveWindows } from '../power-curve'

const streams = vi.hoisted(() => ({ current: {} as Record<string, number[]> }))
vi.mock('../db', () => ({
  prisma: { workout: { findUnique: async () => ({ type: 'Ride' }) } }
}))
vi.mock('../repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findByWorkoutId: async () => streams.current }
}))
vi.mock('../repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async () => ({
      powerZones: [
        { name: 'Low', min: 0, max: 199 },
        { name: 'High', min: 200, max: 500 }
      ]
    })
  }
}))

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

    // From 10 to 30 s: 300 W for 10 s, then 400 W for 10 s
    expect(metrics.averageWatts).toBe(350)
    expect(metrics.normalizedPower).toBe(350)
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

  it.each([
    ['every second', [0, 1, 2, 3, 4, 5, 6], [0, 0, 300, 300, 300, 300, 300]],
    ['with a peak that ends between two samples', [0, 3, 7, 11, 20], [100, 400, 380, 390, 100]]
  ])('gives the power of a selected peak recorded %s', (_name, time, watts) => {
    const [peak] = computePowerCurveWindows(watts, time, [5])
    const metrics = calculateSegmentMetricsFromStreams(
      { time, watts },
      time.findIndex((t) => t >= peak!.startTime),
      time.findLastIndex((t) => t <= peak!.endTime),
      peak
    )

    expect(Math.round(metrics.averageWatts!)).toBe(peak!.power)
  })

  it('gives the same normalized power when a device records twice a second', () => {
    const power = (t: number) => (Math.floor(t / 20) % 2 ? 300 : 100)
    const measure = (step: number) => {
      const time = Array.from({ length: 600 / step + 1 }, (_, i) => i * step)
      const metrics = calculateSegmentMetricsFromStreams(
        { time, watts: time.map(power) },
        0,
        time.length - 1
      )
      return metrics.normalizedPower!
    }
    expect(Math.abs(measure(0.5) - measure(1))).toBeLessThanOrEqual(2)
  })

  it('weights by time and leaves out a pause', () => {
    const time = [0, 1, 2, 3, 13, 23, 623, 633]
    const metrics = calculateSegmentMetricsFromStreams(
      { time, watts: [100, 100, 100, 100, 200, 200, 200, 200] },
      0,
      7
    )
    // The usual step is 10 s: it stands for the first sample and for the one that ends the pause
    expect(metrics.averageWatts).toBeCloseTo((13 * 100 + 40 * 200) / 53)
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

describe('calculateSegmentSummary by time (not by sample)', () => {
  it('weights zones by the time each sample covers', async () => {
    // 60 s at 100 W every second, then 60 s at 300 W every 5 s
    const low = Array.from({ length: 60 }, (_, i) => i + 1)
    const high = Array.from({ length: 12 }, (_, i) => 65 + i * 5)
    streams.current = {
      time: [...low, ...high],
      watts: [...low.map(() => 100), ...high.map(() => 300)]
    }

    const summary = await calculateSegmentSummary('u1', 'w1', {
      start: 0,
      end: 200,
      alignment: 'elapsed_time'
    })

    expect(summary.zoneDistribution!.power.zones.map((z: any) => z.timeSeconds)).toEqual([60, 60])
  })

  it('computes normalized power from seconds, not samples', async () => {
    const time = Array.from({ length: 24 }, (_, i) => i * 5)
    const metrics = calculateSegmentMetricsFromStreams(
      { time, watts: time.map((_, i) => (i < 12 ? 100 : 400)) },
      0,
      23
    )

    expect(metrics.normalizedPower).toBeGreaterThan(300)
  })
})
