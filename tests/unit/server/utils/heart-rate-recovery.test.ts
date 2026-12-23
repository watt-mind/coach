import { describe, expect, it } from 'vitest'
import { calculateHeartRateRecovery } from '../../../../server/utils/interval-detection'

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
