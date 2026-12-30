import { describe, expect, it } from 'vitest'
import { checkRateLimit, getRateLimitKeyFromEvent } from '../../../../server/utils/rate-limit'

describe('rate-limit', () => {
  it('uses the address that the proxy adds, not one the request names', () => {
    const key = (list?: string) =>
      getRateLimitKeyFromEvent({ headers: { 'x-forwarded-for': list } })
    expect(key('198.51.100.7, 203.0.113.5')).toBe('203.0.113.5')
    expect(key('203.0.113.5')).toBe('203.0.113.5')
    expect(key()).toBe('unknown')
  })

  it('allows attempts within the configured window', () => {
    const namespace = `test-${Date.now()}-allow`
    const options = { windowMs: 60_000, maxAttempts: 3, minIntervalMs: 0 }

    expect(checkRateLimit(namespace, 'key', options, 1_000).allowed).toBe(true)
    expect(checkRateLimit(namespace, 'key', options, 2_000).allowed).toBe(true)
    expect(checkRateLimit(namespace, 'key', options, 3_000).allowed).toBe(true)
  })

  it('blocks attempts after the max is reached', () => {
    const namespace = `test-${Date.now()}-block`
    const options = { windowMs: 60_000, maxAttempts: 2, minIntervalMs: 0 }

    expect(checkRateLimit(namespace, 'key', options, 10_000).allowed).toBe(true)
    expect(checkRateLimit(namespace, 'key', options, 11_000).allowed).toBe(true)
    expect(checkRateLimit(namespace, 'key', options, 12_000).allowed).toBe(false)
  })
})
