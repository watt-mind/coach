import { describe, expect, it } from 'vitest'
import { findPeakEfforts } from '../../../../server/utils/interval-detection'
import { calculateBestPowers } from '../../../../server/utils/analytics/best-power'
import { computePowerCurveWindows } from '../../../../server/utils/power-curve'
import { summarizePowerFromWatts } from '../../../../server/utils/power-metrics'
import { pbDetectionService } from '../../../../server/utils/services/pbDetectionService'
import {
  replaceImplausibleHeartRate,
  replaceImplausiblePower
} from '../../../../server/utils/stream-plausibility'

describe('implausible samples (CW-1392)', () => {
  it('takes the lower reading beside an impossible one, and keeps the rest', () => {
    expect(replaceImplausiblePower([200, 30_000, 210, 0, 65_535, 0])).toEqual([
      200, 200, 210, 0, 0, 0
    ])
    expect(replaceImplausiblePower([30_000, 180, 190, 30_000])).toEqual([180, 180, 190, 190])
    expect(replaceImplausiblePower([30_000])).toEqual([0])
    // Nothing tells what happened in a long stretch
    expect(replaceImplausiblePower([200, ...Array(31).fill(65_535), 200])).toEqual([
      200,
      ...Array(31).fill(0),
      200
    ])
    expect(replaceImplausibleHeartRate([150, 255, 152])).toEqual([150, 150, 152])
  })

  it('does not touch the sprint of a track cyclist or real zeros', () => {
    const watts = [0, 0, 900, 2400, 2550, 1800, 0]
    expect(replaceImplausiblePower(watts)).toBe(watts)
  })

  const time = Array.from({ length: 1200 }, (_, i) => i)
  const watts = time.map((i) => (i === 600 ? 30_000 : 200))

  it('gives no record and no peak from one bad sample', () => {
    const records = pbDetectionService.collectCandidates({
      type: 'Ride',
      streams: { time, watts }
    })
    expect(records.length).toBeGreaterThan(2)
    expect(records.every(({ value }) => value === 200)).toBe(true)
    expect(calculateBestPowers(watts, time, [5, 30])).toEqual([200, 200])
    expect(computePowerCurveWindows(watts, time, [5])[0]!.power).toBe(200)
    expect(summarizePowerFromWatts(watts, time)).toEqual({
      averageWatts: 200,
      maxWatts: 200,
      normalizedPower: 200
    })
  })

  it('gives no heart rate peak from static of the strap', () => {
    const bpm = time.map((i) => (i === 600 ? 250 : 150))
    expect(findPeakEfforts(time, bpm, 'heartrate')[0]!.value).toBe(150)
  })
})

describe('power summary of a stream (CW-1392)', () => {
  it('is the same however often the device records', () => {
    // 30 s of 400 W and 30 s of 0 W, in turn
    const everySecond = Array.from({ length: 3600 }, (_, i) => (i % 60 < 30 ? 400 : 0))
    const time = Array.from({ length: 720 }, (_, i) => i * 5)
    const everyFive = time.map((at) => everySecond[at]!)

    const expected = summarizePowerFromWatts(everySecond)!
    const actual = summarizePowerFromWatts(everyFive, time)!
    expect(Math.abs(actual.normalizedPower - expected.normalizedPower)).toBeLessThanOrEqual(1)
    expect(summarizePowerFromWatts(everyFive)!.normalizedPower).toBeLessThan(
      expected.normalizedPower - 10
    )
  })

  it('does not fill missing readings with the one before them', () => {
    const watts = Array.from({ length: 1200 }, (_, i) => (i % 40 < 20 ? 300 : null))
    const time = watts.map((_, i) => i)
    expect(summarizePowerFromWatts(watts, time)).toEqual(summarizePowerFromWatts(watts))

    const coasting = Array.from({ length: 1200 }, (_, i) => {
      if (i % 40 === 20) return 100
      return i % 40 < 20 ? 300 : null
    })
    expect(summarizePowerFromWatts(coasting, time)!.averageWatts).toBe(290)
  })

  it('averages over time', () => {
    // 10 s at 300 W in one sample, then 10 s at 100 W in ten
    const time = [0, ...Array.from({ length: 10 }, (_, i) => 10 + i)]
    expect(summarizePowerFromWatts([300, ...Array(10).fill(100)], time)!.averageWatts).toBe(200)
  })
})
