import { describe, expect, it } from 'vitest'
import { calculateNormalizedPower, resampleToSeconds } from '../../../../server/utils/power-metrics'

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
