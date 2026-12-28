import type { H3Event } from 'h3'
import { checkRateLimit, getRateLimitKeyFromEvent, type RateLimitOptions } from './rate-limit'

const REDEMPTION_WINDOW_MS = 60 * 1000

const ACCOUNT_LIMIT: RateLimitOptions = {
  windowMs: REDEMPTION_WINDOW_MS,
  maxAttempts: 10,
  minIntervalMs: 1000
}

/** A club that joins together shares one address, so it has room for many accounts at once. */
const ADDRESS_LIMIT: RateLimitOptions = {
  windowMs: REDEMPTION_WINDOW_MS,
  maxAttempts: 60
}

export function enforceInviteRedemptionRateLimit(event: H3Event, userId: string) {
  const ip = getRateLimitKeyFromEvent({
    headers: {
      'x-forwarded-for': getHeader(event, 'x-forwarded-for') || undefined
    }
  })

  // The account comes first, so that refused attempts of one athlete don't use up the shared address.
  const allowed =
    checkRateLimit('invite-redemption-account', userId, ACCOUNT_LIMIT).allowed &&
    checkRateLimit('invite-redemption-ip', ip, ADDRESS_LIMIT).allowed

  if (!allowed) {
    throw createError({
      statusCode: 429,
      message: 'Too many invite attempts. Please try again shortly.'
    })
  }
}
