import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { enforceInviteRedemptionRateLimit } from '../../../../server/utils/invite-redemption-rate-limit'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('getHeader', (event: any, name: string) => event.headers[name])
  vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function isAllowed(address: string, userId: string) {
  try {
    enforceInviteRedemptionRateLimit({ headers: { 'x-forwarded-for': address } } as any, userId)
    return true
  } catch (error: any) {
    expect(error.statusCode).toBe(429)
    return false
  }
}

it('lets a club join at the same moment from one address', () => {
  const joined = Array.from({ length: 30 }, (_, i) => isAllowed('203.0.113.1', `club-${i}`))
  expect(joined).not.toContain(false)
})

it('refuses an account that tries again within a second or more than ten times a minute', () => {
  expect(isAllowed('203.0.113.2', 'guesser')).toBe(true)
  expect(isAllowed('203.0.113.2', 'guesser')).toBe(false)
  for (let attempt = 2; attempt <= 10; attempt++) {
    vi.advanceTimersByTime(1000)
    expect(isAllowed('203.0.113.2', 'guesser')).toBe(true)
  }
  vi.advanceTimersByTime(1000)
  expect(isAllowed('203.0.113.2', 'guesser')).toBe(false)
  expect(isAllowed('203.0.113.99', 'guesser')).toBe(false)
})

it('still limits many accounts at one address, without counting refused attempts', () => {
  isAllowed('203.0.113.3', 'impatient')
  for (let i = 0; i < 100; i++) isAllowed('203.0.113.3', 'impatient')
  for (let i = 0; i < 59; i++) expect(isAllowed('203.0.113.3', `many-${i}`)).toBe(true)
  expect(isAllowed('203.0.113.3', 'one-more')).toBe(false)
})
