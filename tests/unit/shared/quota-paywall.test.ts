import { describe, expect, it } from 'vitest'
import { hasQuotaResetPassed, resolveRecommendedUpgradeTier } from '../../../shared/quota-paywall'

describe('quota paywall helpers', () => {
  it('recommends supporter for free users and pro for supporter users', () => {
    expect(resolveRecommendedUpgradeTier('FREE')).toBe('supporter')
    expect(resolveRecommendedUpgradeTier('SUPPORTER')).toBe('pro')
    expect(resolveRecommendedUpgradeTier('PRO')).toBeUndefined()
  })

  it('recognizes reset boundaries without treating invalid dates as passed', () => {
    const now = new Date('2026-07-14T12:00:00.000Z')

    expect(hasQuotaResetPassed('2026-07-14T11:59:59.000Z', now)).toBe(true)
    expect(hasQuotaResetPassed('2026-07-14T12:00:00.000Z', now)).toBe(true)
    expect(hasQuotaResetPassed('2026-07-14T12:00:01.000Z', now)).toBe(false)
    expect(hasQuotaResetPassed('not-a-date', now)).toBe(false)
    expect(hasQuotaResetPassed(null, now)).toBe(false)
  })
})
