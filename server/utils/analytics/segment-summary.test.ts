import { describe, expect, it, vi } from 'vitest'
import {
  calculateSegmentMetricsFromStreams,
  calculateSegmentSummary,
  findRangeIndices
} from './segment-summary'
import { computePowerCurveWindows } from '../power-curve'

const streams = vi.hoisted(() => ({ current: {} as Record<string, any> }))
vi.mock('../db', () => ({
  prisma: {
    workout: { findUnique: async () => ({ type: 'Ride' }) },
    user: { findUnique: async () => null }
  }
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
    }),
    getDefault: async () => null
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
    // The usual step is 10 s: it stands for the sample that ends the pause
    expect(metrics.averageWatts).toBeCloseTo((3 * 100 + 40 * 200) / 43)
  })

  it('does not use strap spikes for the selected average or maximum', () => {
    const metrics = calculateSegmentMetricsFromStreams(
      { time: [0, 5, 10, 15, 20], heartrate: [140, 255, 140, 150, 255] },
      0,
      4
    )
    expect(metrics).toMatchObject({ averageHr: 145, maxHr: 150 })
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

describe('a segment selected by time', () => {
  it('gives the same power as the same selection by sample', () => {
    const recorded = { time: [0, 1, 2], watts: [400, 100, 100] }
    const bySample = calculateSegmentMetricsFromStreams(recorded, 0, 2)
    const byTime = calculateSegmentMetricsFromStreams(recorded, 0, 2, { startTime: 0, endTime: 2 })

    expect(byTime).toEqual(bySample)
    expect(byTime).toMatchObject({ averageWatts: 100, maxWatts: 100, durationSec: 2 })
  })

  const recorded = {
    time: [0, 5, 10, 15],
    distance: [0, 50, 100, 150],
    altitude: [0, 5, 10, 15],
    watts: [100, 100, 100, 320]
  }

  it('measures time, distance, climb and power over the same seconds', () => {
    const metrics = calculateSegmentMetricsFromStreams(recorded, 1, 2, {
      startTime: 2,
      endTime: 13
    })

    expect(metrics.averageWatts).toBeCloseTo(160)
    expect(metrics).toMatchObject({
      startTime: 2,
      endTime: 13,
      durationSec: 11,
      distanceMeters: 110,
      averageSpeed: 10,
      elevationGain: 11,
      gradientPercent: 10
    })
  })

  it('measures a selection between two samples, whose indices are the ones around it', () => {
    const metrics = calculateSegmentMetricsFromStreams(recorded, 1, 2, { startTime: 6, endTime: 9 })
    expect(metrics).toMatchObject({ durationSec: 3, distanceMeters: 30, elevationGain: 3 })
  })

  it('ends with the recording', () => {
    const metrics = calculateSegmentMetricsFromStreams(recorded, 2, 3, {
      startTime: 8,
      endTime: 60
    })
    expect(metrics).toMatchObject({ endTime: 15, durationSec: 7, distanceMeters: 70 })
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
  it('counts only recorded seconds when the power stream ends early', async () => {
    streams.current = {
      time: [0, 5, 10, 15, 20, 25, 30],
      watts: [100, 100, 300, 300]
    }

    const summary = await calculateSegmentSummary('u1', 'w1', {
      start: 2,
      end: 27,
      alignment: 'elapsed_time'
    })

    expect(summary.averageWatts).toBeCloseTo((3 * 100 + 10 * 300) / 13)
    expect(summary.zoneDistribution!.power.zones.map((zone: any) => zone.timeSeconds)).toEqual([
      3, 10
    ])
  })

  it('counts samples as seconds in zones when the recording has no clock', async () => {
    streams.current = { distance: [0, 10, 20, 30], watts: [100, 100, 300, 300] }
    const summary = await calculateSegmentSummary('u1', 'w1', {
      start: 0,
      end: 30,
      alignment: 'distance'
    })
    expect(summary.zoneDistribution!.power.zones.map((z: any) => z.timeSeconds)).toEqual([2, 2])
  })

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

  it.each([
    ['elapsed_time', 2, 13],
    ['percent_complete', (2 / 15) * 100, (13 / 15) * 100]
  ] as const)(
    'counts the same seconds in zones and averages by %s',
    async (alignment, start, end) => {
      streams.current = {
        time: [0, 5, 10, 15],
        distance: [0, 50, 100, 150],
        watts: [100, 100, 100, 320]
      }

      const summary = await calculateSegmentSummary('u1', 'w1', { start, end, alignment })

      expect(summary.averageWatts).toBeCloseTo(160)
      expect(summary.distanceMeters).toBeCloseTo(110)
      const [low, high] = summary.zoneDistribution!.power.zones
      expect(low.timeSeconds).toBeCloseTo(8)
      expect(high.timeSeconds).toBeCloseTo(3)
    }
  )

  it('counts no zone time while the power meter was off, like the whole workout', async () => {
    streams.current = {
      time: [0, 1, 2, 3, 4],
      watts: [300, 300, 0, 0, 300],
      extrasMeta: { powerReadings: { gaps: [[2, 3]] } }
    }

    const summary = await calculateSegmentSummary('u1', 'w1', {
      start: 0,
      end: 4,
      alignment: 'elapsed_time'
    })

    expect(summary.zoneDistribution!.power.zones.map((z: any) => z.timeSeconds)).toEqual([0, 2])
  })

  it('leaves the time when the power meter was off out of the power figures', async () => {
    streams.current = {
      time: [0, 1, 2, 3, 4],
      watts: [200, 200, 200, 0, 0],
      extrasMeta: { powerReadings: { gaps: [[3, 4]] } }
    }

    const summary = await calculateSegmentSummary('u1', 'w1', {
      start: 0,
      end: 4,
      alignment: 'elapsed_time'
    })

    expect(summary).toMatchObject({ averageWatts: 200, normalizedPower: 200, maxWatts: 200 })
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

describe('a short selection by time', () => {
  const recorded = { time: [0, 5, 10, 15], distance: [0, 50, 100, 150] }

  it.each([
    [6, 9, 3, 30],
    [6, 11, 5, 50]
  ])('is measured from %i to %i s', async (start, end, durationSec, distanceMeters) => {
    streams.current = recorded

    const summary = await calculateSegmentSummary('u1', 'w1', {
      start,
      end,
      alignment: 'elapsed_time'
    })

    expect(summary).toMatchObject({ durationSec, distanceMeters })
  })

  it('counts the second before the first sample in duration and power alike', () => {
    const late = { time: [1, 2, 3], watts: [400, 100, 100] }
    const measure = (startTime: number) =>
      calculateSegmentMetricsFromStreams(late, 0, 2, { startTime, endTime: 3 })

    expect(measure(0)).toMatchObject({ durationSec: 3, averageWatts: 200 })
    expect(measure(1)).toMatchObject({ durationSec: 2, averageWatts: 100 })
  })
})
