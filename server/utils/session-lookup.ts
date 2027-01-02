import type { H3Event } from 'h3'
import { prisma } from './db'

export const AUTH_SESSION_LOOKUP_KEY = '_authSessionLookup'
export const RESOLVED_FULL_USER_KEY = '_resolvedFullUser'

export const SESSION_LOOKUP_SELECT = {
  sessionToken: true,
  userId: true,
  expires: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      image: true,
      isAdmin: true,
      timezone: true,
      language: true,
      uiLanguage: true,
      termsAcceptedAt: true,
      healthConsentAcceptedAt: true,
      developerStatementAcceptedAt: true,
      deactivatedAt: true
    }
  }
} as const

export interface CachedSessionLookup {
  token: string
  row: {
    sessionToken: string
    userId: string
    expires: Date
    user: {
      id: string
      name: string | null
      email: string
      emailVerified: Date | null
      image: string | null
      isAdmin: boolean
      timezone: string | null
      language: string | null
      uiLanguage: string | null
      termsAcceptedAt: Date | null
      healthConsentAcceptedAt: Date | null
      developerStatementAcceptedAt: Date | null
      deactivatedAt: Date | null
    }
  } | null
}

/**
 * Loads the session and only the scalar user fields needed by auth/session callbacks,
 * avoiding detoasting large JSON/text columns on User.
 */
export async function lookupSessionByToken(
  sessionToken: string
): Promise<CachedSessionLookup['row']> {
  return prisma.session.findUnique({
    where: { sessionToken },
    select: SESSION_LOOKUP_SELECT
  })
}

export function getCachedSessionLookup(
  event: H3Event | null | undefined,
  sessionToken: string
): CachedSessionLookup | null {
  const cached = (event?.context as Record<string, unknown> | undefined)?.[
    AUTH_SESSION_LOOKUP_KEY
  ] as CachedSessionLookup | undefined
  if (cached && cached.token === sessionToken) {
    return cached
  }
  return null
}

export function setCachedSessionLookup(
  event: H3Event | null | undefined,
  sessionToken: string,
  row: CachedSessionLookup['row']
): void {
  if (!event?.context) return
  ;(event.context as Record<string, unknown>)[AUTH_SESSION_LOOKUP_KEY] = {
    token: sessionToken,
    row
  } satisfies CachedSessionLookup
}
