import { createHash, timingSafeEqual } from 'node:crypto'
import { deleteCookie, getCookie } from 'h3'
import type { H3Event } from 'h3'

export const IMPERSONATED_USER_COOKIE = 'auth.impersonated_user_id'
export const IMPERSONATION_META_COOKIE = 'auth.impersonation_meta'

/** Identifies the sign-in session of a request, or null when it has none. */
function sessionFingerprint(event: H3Event): string | null {
  const tokens = ['next-auth.session-token', '__Secure-next-auth.session-token'].map(
    (name) => getCookie(event, name) || ''
  )
  if (!tokens.some(Boolean)) return null
  return createHash('sha256').update(tokens.join('|')).digest('hex')
}

/** Cookie value that selects a user for the current sign-in session only. */
export function createImpersonationCookie(event: H3Event, userId: string): string | null {
  const fingerprint = sessionFingerprint(event)
  return fingerprint && `${userId}.${fingerprint}`
}

/** The impersonated user, when impersonation was started in the current sign-in session. */
export function getImpersonatedUserId(event: H3Event): string | null {
  const value = getCookie(event, IMPERSONATED_USER_COOKIE)
  if (!value) return null

  const userId = value.slice(0, Math.max(value.lastIndexOf('.'), 0))
  const expected = userId && createImpersonationCookie(event, userId)
  if (!expected) return null

  const a = Buffer.from(value)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b) ? userId : null
}

export function clearImpersonationCookies(event: H3Event) {
  deleteCookie(event, IMPERSONATED_USER_COOKIE)
  deleteCookie(event, IMPERSONATION_META_COOKIE)
}
