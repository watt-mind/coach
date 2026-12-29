import { describe, expect, it } from 'vitest'
import { calculateBestPowers } from './analytics/best-power'
import { findPeakEfforts } from './interval-detection'
import { computePowerCurveWindows } from './power-curve'

describe('computePowerCurveWindows', () => {
  it('finds the best window for regular 1 Hz samples', () => {
    const watts = [100, 100, 200, 200, 200, 100, 100]
    const time = watts.map((_, index) => index)

    const [window] = computePowerCurveWindows(watts, time, [2])

    expect(window).toMatchObject({
      duration: 2,
      power: 200,
      startIndex: 2,
      endIndex: 3,
      startTime: 1,
      endTime: 3
    })
  })

  it('keeps the original clock for efforts before a power meter stops recording', () => {
    const time = Array.from({ length: 720 }, (_, index) => index * 5)
    const watts = Array.from({ length: 360 }, (_, index) => (index < 120 ? 150 : 300))

    const [window] = computePowerCurveWindows(watts, time, [1200])
    expect(window).toMatchObject({ power: 300, startTime: 595, endTime: 1795 })
    expect(calculateBestPowers(watts, time, [1200, 3600])).toEqual([300, 0])
    expect(findPeakEfforts(time, watts, 'power').find((p) => p.duration === 1200)?.value).toBe(300)
  })

  it('uses timestamps instead of assuming regular samples', () => {
    const watts = [100, 400, 400, 100]
    const time = [0, 3, 7, 10]

    const [window] = computePowerCurveWindows(watts, time, [4])

    expect(window).toMatchObject({
      power: 400,
      startIndex: 1,
      endIndex: 2,
      startTime: 0,
      endTime: 4
    })
  })

  it('skips durations that are longer than the workout', () => {
    const result = computePowerCurveWindows([100, 200, 300], [0, 1, 2], [5])

    expect(result).toEqual([])
  })

  it('normalizes invalid and negative watts without shifting indices', () => {
    const watts = [100, 'bad', -20, 300, 300, 300]
    const time = [0, 1, 2, 3, 4, 5]

    const [window] = computePowerCurveWindows(watts, time, [2])

    expect(window).toMatchObject({
      power: 300,
      startIndex: 3,
      endIndex: 4
    })
  })

  it('counts a recording pause as 0 W', () => {
    const watts = Array.from({ length: 1200 }, () => 300)
    // 10 minutes of riding, a 5 minute stop, 10 more minutes
    const time = watts.map((_, i) => (i < 600 ? i : i + 300))

    const [window] = computePowerCurveWindows(watts, time, [1200])

    // 900 recorded and 300 paused seconds fill the 20 minutes
    expect(window).toMatchObject({ power: 225, startIndex: 0, endIndex: 899, endTime: 1199 })
  })

  it('does not treat a short dropout as a pause', () => {
    const watts = Array.from({ length: 300 }, () => 300)
    const time = watts.map((_, i) => (i < 150 ? i : i + 20))

    expect(computePowerCurveWindows(watts, time, [300])[0]?.power).toBe(300)
  })

  it.each([5, 15])('does not treat a stream sampled every %i s as paused', (step) => {
    const watts = Array.from({ length: 100 }, () => 250)
    const [window] = computePowerCurveWindows(
      watts,
      watts.map((_, i) => i * step),
      [300]
    )

    expect(window?.power).toBe(250)
  })

  it('averages exactly the requested seconds', () => {
    const watts = [0, 0, 600, 600, 600, 600, 600, 0, 0]

    expect(computePowerCurveWindows(watts, [...watts.keys()], [5])[0]?.power).toBe(600)
  })

  it('agrees with records and the aggregate curve on a 19 minute effort', () => {
    // 19 minutes at 300 W, then a minute of nothing: 285 W over the full 20 minutes
    const watts = [0, ...Array<number>(1140).fill(300), ...Array<number>(60).fill(0)]
    const time = [...watts.keys()]

    expect(computePowerCurveWindows(watts, time, [1200])[0]?.power).toBe(285)
    expect(findPeakEfforts(time, watts, 'power').find((p) => p.duration === 1200)?.value).toBe(285)
    expect(calculateBestPowers(watts, time, [1200])).toEqual([285])
  })

  it('does not accept a window the recording never covers', () => {
    const watts = Array<number>(1140).fill(300)
    const time = [...watts.keys()]

    expect(computePowerCurveWindows(watts, time, [1200])).toEqual([])
    expect(findPeakEfforts(time, watts, 'power').some((p) => p.duration === 1200)).toBe(false)
  })

  it('reads a stream sampled every 15 s as continuous everywhere', () => {
    const watts = Array<number>(100).fill(250)
    const time = watts.map((_, i) => i * 15)

    expect(computePowerCurveWindows(watts, time, [300])[0]?.power).toBe(250)
    expect(calculateBestPowers(watts, time, [300])).toEqual([250])
    expect(findPeakEfforts(time, watts, 'power').find((p) => p.duration === 300)?.value).toBe(250)
  })

  it('handles a 6 hour 1 Hz stream quickly', () => {
    const watts = Array.from({ length: 6 * 3600 }, (_, i) => 150 + (i % 97))
    const started = performance.now()

    computePowerCurveWindows(watts, [...watts.keys()])

    expect(performance.now() - started).toBeLessThan(1000)
  })
})

it('counts negative power as 0 in every best effort', () => {
  const watts = [200, 200, -100, 200, 200]
  const time = [0, 1, 2, 3, 4]

  expect(computePowerCurveWindows(watts, time, [5])[0]!.power).toBe(160)
  expect(calculateBestPowers(watts, time, [5])).toEqual([160])
  expect(findPeakEfforts(time, watts, 'power', [{ sec: 5, label: '5s' }])[0]!.value).toBe(160)
})
