import { randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import { secretsMatch } from '../secret-compare'

/** Unguessable `state` value for connecting an integration over OAuth. */
export function generateOAuthState(): string {
  return randomBytes(32).toString('hex')
}

/** Remembers which account starts connecting a provider, and returns the `state` to send along. */
export function startOAuthConnection(event: H3Event, provider: string, userId: string): string {
  const state = generateOAuthState()
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 600, // 10 minutes
    path: '/'
  }

  setCookie(event, `${provider}_oauth_state`, state, cookieOptions)
  setCookie(event, `${provider}_oauth_user`, userId, cookieOptions)
  return state
}

/**
 * Whether this callback belongs to a connection that the signed-in account started itself.
 * Works once: the remembered values are cleared either way.
 */
export function finishOAuthConnection(
  event: H3Event,
  provider: string,
  userId: string | undefined,
  state: unknown
): boolean {
  const storedState = getCookie(event, `${provider}_oauth_state`)
  const startedByUserId = getCookie(event, `${provider}_oauth_user`)
  deleteCookie(event, `${provider}_oauth_state`)
  deleteCookie(event, `${provider}_oauth_user`)

  return secretsMatch(state, storedState ?? '') && Boolean(userId) && startedByUserId === userId
}
