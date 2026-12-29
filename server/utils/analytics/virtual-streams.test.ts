import { describe, expect, it } from 'vitest'
import { calculateVirtualStream } from './virtual-streams'
import { percentCompleteAxis } from './percent-complete'
import { calculateWPrimeBalance } from '../performance-metrics'

describe('calculateVirtualStream', () => {
  const time = [0, 1, 2]

  it.each(['torque', 'decoupling_ratio', 'power_hr_ratio', 'w_balance'] as const)(
    'gives no %s from an empty or all-zero power stream',
    (field) => {
      const streams = { time, heartrate: [120, 130, 140], cadence: [80, 80, 80] }
      const settings = { ftp: 250, w_prime: 20000 }

      expect(calculateVirtualStream(field, { ...streams, watts: [] }, settings)).toEqual([])
      expect(calculateVirtualStream(field, { ...streams, watts: [0, 0, 0] }, settings)).toEqual([])
    }
  )

  it('stops torque and W′ balance when the power meter stops, keeping measured coasting', () => {
    const streams = { time: [0, 1, 2, 3], watts: [400, 0], cadence: [80, 80, 80, 80] }
    const balance = calculateVirtualStream('w_balance', streams, { ftp: 200, w_prime: 20000 })

    expect(balance[0]).toBe(19800)
    expect(balance[1]).toBeGreaterThan(19800)
    expect(balance.slice(2)).toEqual([null, null])
    expect(calculateVirtualStream('torque', streams)).toEqual([47.7, 0, null, null])
  })

  it('stops torque when the cadence stream ends before power', () => {
    expect(
      calculateVirtualStream('torque', { time, watts: [400, 400, 400], cadence: [80] })
    ).toEqual([47.7, null, null])
  })

  it('gives no ratio while the heart rate sensor sent nothing', () => {
    const streams = { time, watts: [100, 100, 100], heartrate: [100, 0, 125] }

    expect(calculateVirtualStream('power_hr_ratio', streams)).toEqual([1, null, 0.8])
  })

  it('gives no VAM without altitude', () => {
    expect(calculateVirtualStream('vam', { time, altitude: [] })).toEqual([])
  })

  it.each([1, 5])('gives the same VAM when recorded every %i s', (step) => {
    // Level for 120 s, then 15 m up in 30 s
    const at = Array.from({ length: 150 / step + 1 }, (_, i) => i * step)
    const altitude = at.map((t) => 100 + Math.max(0, t - 120) / 2)
    const vam = calculateVirtualStream('vam', { time: at, altitude })

    expect(vam.at(-1)).toBe(1800)
    expect(vam[at.indexOf(25)]).toBeNull()
    expect(vam[at.indexOf(30)]).toBe(0)
  })

  it("gives the W' balance of the activity page", () => {
    const settings = { ftp: 200, w_prime: 20000 }
    const short = { time: [0, 1, 2, 3], watts: [400, 400, 400, 400] }
    expect(calculateVirtualStream('w_balance', short, settings).at(-1)).toBe(19200)

    // Efforts, rest and a pause
    const at = [...Array(300).keys()].map((t) => (t < 200 ? t : t + 600))
    const watts = at.map((t) => (t % 60 < 30 ? 450 : 90))
    expect(calculateVirtualStream('w_balance', { time: at, watts }, settings)).toEqual(
      calculateWPrimeBalance(watts, at, 200, 20000).wPrimeBalance.map((joules) =>
        Math.round(joules!)
      )
    )
  })
})

describe('percentCompleteAxis', () => {
  it('follows elapsed time, and sample position when there is none', () => {
    expect(percentCompleteAxis([0, 1, 10])).toEqual([0, 10, 100])
    expect(percentCompleteAxis([], 3)).toEqual([0, 50, 100])
  })
})
