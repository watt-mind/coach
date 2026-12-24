import { describe, expect, it } from 'vitest'
import { isLifetimeSubscriber } from '../../../../server/utils/lifetime-subscription'

describe('lifetime-subscription helpers', () => {
  it('detects CONTRIBUTOR as lifetime access', () => {
    expect(isLifetimeSubscriber({ subscriptionStatus: 'CONTRIBUTOR' })).toBe(true)
    expect(isLifetimeSubscriber({ subscriptionStatus: 'ACTIVE' })).toBe(false)
  })
})
