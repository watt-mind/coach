import { describe, expect, it } from 'vitest'
import {
  calculateHeartRateRecovery,
  findPeakEfforts
} from '../../../../server/utils/interval-detection'

describe('calculateHeartRateRecovery', () => {
  it('uses the next real reading when the strap drops out at 60 seconds', () => {
    expect(calculateHeartRateRecovery([0, 30, 60, 65], [180, 160, 0, 140])).toMatchObject({
      recoveryHr: 140,
      drops: 40
    })
  })

  it('uses the last real reading when the strap stops before 60 seconds', () => {
    expect(calculateHeartRateRecovery([0, 30, 60], [180, 160, 0])).toMatchObject({
      recoveryHr: 160,
      drops: 20
    })
  })

  it('returns nothing when no reading follows the peak', () => {
    expect(calculateHeartRateRecovery([0, 30, 60], [180, 0, 0])).toBeNull()
  })
})

describe('heart rate gaps (CW-1129)', () => {
  it('does not report a reading minutes after the peak as one-minute recovery', () => {
    expect(calculateHeartRateRecovery([0, 30, 600], [180, 160, 100])).toMatchObject({
      recoveryHr: 160
    })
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
