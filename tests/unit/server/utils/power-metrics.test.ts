import { describe, expect, it } from 'vitest'
import {
  calculateNormalizedPower,
  coversWorkoutWithPower,
  resampleToSeconds,
  sampleSeconds,
  summarizePowerFromWatts
} from '../../../../server/utils/power-metrics'
import { sampleCoverageSeconds } from '../../../../shared/sample-clock'

function legacyCalculateNormalizedPower(wattsArray: number[]): number {
  if (wattsArray.length < 30) {
    const avg = wattsArray.reduce((sum, w) => sum + w, 0) / wattsArray.length
    return avg
  }
  const rolling30s: number[] = []
  for (let i = 0; i <= wattsArray.length - 30; i++) {
    const avg30s = wattsArray.slice(i, i + 30).reduce((sum, w) => sum + w, 0) / 30
    rolling30s.push(avg30s)
  }
  const fourthPowerMean =
    rolling30s.reduce((sum, value) => sum + Math.pow(value, 4), 0) / rolling30s.length
  return Math.pow(fourthPowerMean, 0.25)
}

function legacyResampleToSeconds(watts: number[], time?: number[] | null): number[] {
  if (!time || time.length !== watts.length) return watts
  return watts.flatMap((value, i) => {
    const seconds = Math.round((time[i + 1] ?? 0) - time[i]!)
    return seconds > 1 && seconds <= 30 ? Array<number>(seconds).fill(value) : value
  })
}

describe('power-metrics parity (Finding 17)', () => {
  it('matches legacy calculateNormalizedPower across short, variable, zero-filled, and nullable streams', () => {
    const cases: number[][] = [
      [200, 210, 220],
      Array.from({ length: 30 }, (_, i) => 180 + i),
      // Variable ride with coasting zeros, surges, and fractional values
      Array.from({ length: 1800 }, (_, i) =>
        i % 90 < 15 ? 0 : i % 120 < 20 ? 410.5 : 195 + Math.sin(i / 25) * 45
      ),
      // Nulls coerced by arithmetic in JS, identical to legacy reduce
      [...Array.from({ length: 40 }, (_, i) => (i % 7 === 0 ? (null as unknown as number) : 220))]
    ]

    for (const watts of cases) {
      expect(calculateNormalizedPower(watts)).toBeCloseTo(legacyCalculateNormalizedPower(watts), 10)
    }
  })

  it('matches legacy resampleToSeconds for 1Hz, smart-recording gaps, and long pauses', () => {
    const steadyTime = Array.from({ length: 100 }, (_, i) => i)
    const steadyWatts = Array.from({ length: 100 }, (_, i) => 200 + (i % 30))
    expect(resampleToSeconds(steadyWatts, steadyTime)).toEqual(
      legacyResampleToSeconds(steadyWatts, steadyTime)
    )
    // 1Hz fast-path avoids copying when no expansion is needed
    expect(resampleToSeconds(steadyWatts, steadyTime)).toBe(steadyWatts)

    // Mix of 1s, 3s, 15s, 30s (expanded), 31s & 120s pauses (not expanded), and 0s duplicate timestamp
    const gappedTime = [0, 1, 4, 19, 49, 80, 200, 200, 201, 206]
    const gappedWatts = [180, 220, 250, 0, 300, 150, 200, 210, 230, 240]
    expect(resampleToSeconds(gappedWatts, gappedTime)).toEqual(
      legacyResampleToSeconds(gappedWatts, gappedTime)
    )
  })
})

describe('how long a sample stands', () => {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

  it.each([20, 60, 120])('holds a reading until the next one, %i s later', (interval) => {
    const time = Array.from({ length: 3600 / interval }, (_, i) => i * interval)
    const watts = time.map((_, i) => (i % 2 ? 100 : 300))

    expect(sum(sampleSeconds(time))).toBe(3600)
    expect(resampleToSeconds(watts, time)).toHaveLength(3600)
    expect(coversWorkoutWithPower({ watts, time }, 3600)).toBe(true)
    expect(summarizePowerFromWatts(watts, time)!.averageWatts).toBe(200)
  })

  it('takes a much longer gap in a slow recording for a pause', () => {
    const time = [0, 60, 120, 180, 1980, 2040, 2100, 2160]
    expect(sampleSeconds(time)).toEqual(Array(8).fill(60))
    expect(resampleToSeconds(Array(8).fill(200), time)).toHaveLength(480)
  })

  it('counts the last reading of a fixed-rate recording as much as the others', () => {
    const time = [0, 60, 120, 180]
    expect(summarizePowerFromWatts([100, 100, 100, 300], time)!.averageWatts).toBe(150)
    expect(sampleSeconds(time)).toEqual(sampleCoverageSeconds(time))
  })

  it('leaves a recording at one reading per second as it was, also with a pause', () => {
    const time = [...Array(40).keys(), ...Array.from({ length: 40 }, (_, i) => 600 + i)]
    const watts = time.map((_, i) => 100 + i)
    expect(resampleToSeconds(watts, time)).toBe(watts)
    expect(sampleSeconds(time)).toEqual(Array(80).fill(1))
  })

  it('does not fill hours with one reading when the clock jumps', () => {
    expect(sampleSeconds([0, 1.7e9])).toEqual([1, 1])
    expect(resampleToSeconds([200, 200], [0, 1.7e9])).toEqual([200, 200])
  })

  it('leaves smart recordings as they were', () => {
    // Mostly 1 to 14 seconds apart, with stops of 31 to 90 seconds
    const time = [0]
    for (let i = 1; i < 900; i++) {
      time.push(time[i - 1]! + (i % 40 === 0 ? 31 + (i % 60) : 1 + ((i * 7) % 14)))
    }
    const watts = time.map((_, i) => 150 + (i % 9) * 10)
    expect(resampleToSeconds(watts, time)).toEqual(legacyResampleToSeconds(watts, time))
    expect(sampleSeconds(time)).toEqual(
      time.map((at, i) => {
        const seconds = (time[i + 1] ?? 0) - at
        return seconds > 1 && seconds <= 60 ? seconds : 1
      })
    )
  })
})
