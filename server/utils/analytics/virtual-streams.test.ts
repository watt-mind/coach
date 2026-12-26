import { describe, expect, it } from 'vitest'
import { calculateVirtualStream } from './virtual-streams'
import { percentCompleteAxis } from './percent-complete'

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

  it('gives no ratio while the heart rate sensor sent nothing', () => {
    const streams = { time, watts: [100, 100, 100], heartrate: [100, 0, 125] }

    expect(calculateVirtualStream('power_hr_ratio', streams)).toEqual([1, null, 0.8])
  })

  it('gives no VAM without altitude', () => {
    expect(calculateVirtualStream('vam', { time, altitude: [] })).toEqual([])
  })
})

describe('percentCompleteAxis', () => {
  it('follows elapsed time, and sample position when there is none', () => {
    expect(percentCompleteAxis([0, 1, 10])).toEqual([0, 10, 100])
    expect(percentCompleteAxis([], 3)).toEqual([0, 50, 100])
  })
})
