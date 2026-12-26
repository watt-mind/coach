import { describe, expect, it } from 'vitest'
import {
  calculateHeartRateRecovery,
  calculateRecoveryRateTrend,
  findPeakEfforts,
  type Interval
} from '../../../../server/utils/interval-detection'

describe('calculateHeartRateRecovery', () => {
  it('uses the next real reading when the strap drops out at 60 seconds', () => {
    expect(calculateHeartRateRecovery([0, 30, 60, 65], [180, 160, 0, 140])).toMatchObject({
      recoveryHr: 140,
      drops: 40
    })
  })

  it('takes no reading from long before 60 seconds for the recovery of a minute', () => {
    expect(calculateHeartRateRecovery([0, 30, 60], [180, 160, 0])).toBeNull()
    expect(calculateHeartRateRecovery([0, 1, 5], [180, 178, 170])).toBeNull()
  })

  it('takes no reading from after a pause', () => {
    const times = [...Array.from({ length: 11 }, (_, i) => i), 60, 61]
    expect(
      calculateHeartRateRecovery(
        times,
        times.map((t) => (t === 0 ? 180 : 120))
      )
    ).toBeNull()
  })

  it('returns nothing when no reading follows the peak', () => {
    expect(calculateHeartRateRecovery([0, 30, 60], [180, 0, 0])).toBeNull()
  })
})

describe('calculateRecoveryRateTrend', () => {
  const work = { type: 'WORK', start_index: 0, end_index: 5 } as Interval

  it('reads the heart rate near 30, 60 and 90 seconds', () => {
    const times = Array.from({ length: 21 }, (_, i) => i * 5)
    const hr = times.map((t) => (t <= 25 ? 180 : 180 - (t - 25)))
    hr[17] = 0

    expect(calculateRecoveryRateTrend(times, hr, [work])).toMatchObject([
      { drop30s: 30, drop60s: 55, drop90s: null }
    ])
  })

  it('has no drop across a pause', () => {
    const times = [0, 1, 2, 3, 4, 5, 305, 306]
    const hr = [180, 180, 180, 180, 180, 180, 120, 120]

    expect(calculateRecoveryRateTrend(times, hr, [work])).toMatchObject([
      { drop30s: null, drop60s: null, drop90s: null }
    ])
  })
})

describe('heart rate gaps (CW-1129)', () => {
  it('does not report a reading minutes after the peak as one-minute recovery', () => {
    expect(calculateHeartRateRecovery([0, 30, 600], [180, 160, 100])).toBeNull()
    expect(calculateHeartRateRecovery([0, 600], [180, 100])).toBeNull()
  })

  it('ignores 0 bpm samples in peaks and skips windows that are mostly gap', () => {
    const times = Array.from({ length: 121 }, (_, i) => i)
    const hr = times.map((t) => (t % 20 === 0 ? 0 : 150))
    expect(findPeakEfforts(times, hr, 'heartrate').find((p) => p.duration === 60)?.value).toBe(150)

    const mostlyGap = times.map((t) => (t % 2 === 0 ? 0 : 150))
    expect(
      findPeakEfforts(times, mostlyGap, 'heartrate').find((p) => p.duration === 60)
    ).toBeUndefined()
  })
})
