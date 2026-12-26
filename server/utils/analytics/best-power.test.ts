import { describe, expect, it } from 'vitest'
import { findBestWindows } from '../interval-detection'
import { replaceImplausiblePower } from '../stream-plausibility'
import { calculateBestPowers, regularBestPowers } from './best-power'

const samples = (count: number, watts: number) => Array.from({ length: count }, () => watts)
const clock = (count: number, step = 1, start = 0) =>
  Array.from({ length: count }, (_, i) => start + i * step)

describe('calculateBestPowers', () => {
  it('reports a 60 s effort sampled every 5 s in the 60 s bucket', () => {
    expect(calculateBestPowers(samples(12, 300), clock(12, 5), [5, 60, 120])).toEqual([300, 300, 0])
  })

  it('weights each irregular sample by the time since the previous one', () => {
    // 100 W for the typical 8 s, 400 W for 2 s, 200 W for 8 s
    expect(calculateBestPowers([100, 400, 200], [0, 2, 10], [10, 18])).toEqual([240, 178])
  })

  it('holds across a gap of exactly 10 s', () => {
    expect(calculateBestPowers([300, 300], [0, 10], [20])).toEqual([300])
  })

  it('counts a longer pause as 0 W', () => {
    const watts = [...samples(30, 300), ...samples(30, 300)]
    const time = [...clock(30), ...clock(30, 1, 90)]

    // The second block starts 61 s after the first ends, so no 60 s window is full.
    expect(calculateBestPowers(watts, time, [30, 60])).toEqual([300, 150])
  })

  it('does not fill a very long pause with power', () => {
    const time = [...clock(5), ...clock(5, 1, 100_000)]

    expect(calculateBestPowers(samples(10, 300), time, [10, 3600])).toEqual([150, 0])
  })

  it('matches index-based results for 1 Hz streams', () => {
    const watts = Array.from({ length: 600 }, (_, i) => 150 + (i % 97))
    const durations = [5, 60, 300]

    expect(calculateBestPowers(watts, clock(600), durations)).toEqual(
      calculateBestPowers(watts, null, durations)
    )
  })

  it.each([
    ['missing', undefined],
    ['shorter than the power stream', [0, 5]]
  ])('treats one sample as one second when time is %s', (_name, time) => {
    expect(calculateBestPowers(samples(12, 300), time, [12, 60])).toEqual([300, 0])
  })

  it('ignores samples whose timestamp does not move forward', () => {
    expect(calculateBestPowers([300, 900, 300], [0, 0, 1], [2])).toEqual([300])
  })

  it('returns zeros without power data', () => {
    expect(calculateBestPowers([], [], [5])).toEqual([0])
    expect(calculateBestPowers(null, null, [5])).toEqual([0])
  })

  it.each([
    ['never advances', () => 0],
    ['freezes partway', (i: number) => Math.min(i, 59)],
    ['restarts halfway', (i: number) => (i < 60 ? i : i - 60)],
    ['has one corrupt high value', (i: number) => (i === 5 ? 1e9 : i)]
  ])('counts samples as seconds when the clock %s', (_name, clock) => {
    const watts = Array.from({ length: 120 }, (_, i) => (i < 60 ? 100 : 300))
    expect(
      calculateBestPowers(
        watts,
        watts.map((_, i) => clock(i)),
        [60, 120]
      )
    ).toEqual([300, 200])
  })
})

it('only uses integer sums for regular seconds and agrees with weighted windows', () => {
  const durations = [1, 2, 3, 5, 20]
  for (const [watts, time, regular] of [
    [[1, 2, 9, 0, 4], [8, 9, 10, 11, 12], true],
    [[2, 8, 7], [0, 2, 3], false],
    [[3, 5, 7], [0, 1, 80], false],
    [[3, 4], null, false],
    [[null, 2], [0, 1], false],
    [[1, 2], [0, null], false],
    [[1, 2], [1, 1], false],
    [[3, 4], [1], false],
    [[1.5, 2], [0, 1], false],
    [[3, Infinity], [0, 1], false],
    [[NaN, 2], [0, 1], false],
    [[1, 2], [0, -Infinity], false],
    [[5, '2'], [0, 1], false]
  ] as unknown as [number[], number[] | null, boolean][]) {
    const windowsOf = (values: number[]) =>
      findBestWindows(time, values, durations, { pauses: 'zero' }).map((w) =>
        Math.round(w?.average ?? 0)
      )
    expect(regularBestPowers(watts, time, durations)).toEqual(regular ? windowsOf(watts) : null)
    expect(calculateBestPowers(watts, time, durations)).toEqual(
      windowsOf(replaceImplausiblePower(watts))
    )
  }
})
