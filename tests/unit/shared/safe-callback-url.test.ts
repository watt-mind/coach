import { describe, expect, it } from 'vitest'
import { sanitizeCallbackUrl } from '../../../shared/safe-callback-url'

describe('sanitizeCallbackUrl', () => {
  it('uses the first value when redirect is repeated in the query string', () => {
    expect(sanitizeCallbackUrl(['/dashboard', '/settings'])).toBe('/dashboard')
  })

  it('falls back when the callback is missing or unsafe', () => {
    expect(sanitizeCallbackUrl(undefined)).toBe('/dashboard')
    expect(sanitizeCallbackUrl('https://evil.test')).toBe('/dashboard')
  })

  it.each(['/\t/other.test', '/\n/other.test', '/\r/other.test', '/settings\u0000', '\t/settings'])(
    'falls back when the callback has a control character: %j',
    (value) => {
      expect(sanitizeCallbackUrl(value)).toBe('/dashboard')
    }
  )

  it('keeps an encoded relative callback unchanged', () => {
    const value =
      '/api/oauth/authorize?client_id=a&redirect_uri=coachwatts%3A%2F%2Foauth%2Fcallback&scope=a+b&state=%5C%09'
    expect(sanitizeCallbackUrl(value)).toBe(value)
  })
})
