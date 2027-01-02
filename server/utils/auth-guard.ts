import type { User } from '@prisma/client'
import { createError, getHeader } from 'h3'
import type { H3Event } from 'h3'
import { oauthRepository } from './repositories/oauthRepository'
import { validateApiKey } from './auth-api-key'
import { getServerSession } from './session'
import { RESOLVED_FULL_USER_KEY } from './session-lookup'
import { prisma } from './db'
import { rejectOfficialAppForDevelopers } from './developer-account'

/**
 * Validates an OAuth Bearer token.
 * @returns The user and token info if valid, null otherwise.
 */
export async function validateOAuthToken(event: H3Event) {
  let authHeader: string | undefined
  if (event && event.node && event.node.req) {
    authHeader = getHeader(event, 'Authorization') || getHeader(event, 'authorization')
  } else if (event) {
    const headers =
      (event as any).headers || (event as any).node?.req?.headers || (event as any).req?.headers
    authHeader = headers?.['authorization'] || headers?.['Authorization']
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null
  }

  const tokenValue = authHeader.substring(7)
  const token = await oauthRepository.getAccessToken(tokenValue)

  if (!token || (token.accessTokenExpiresAt && token.accessTokenExpiresAt < new Date())) {
    return null
  }

  // REST only accepts legacy resource-less tokens; bound tokens belong to their audience.
  if (token.resource) {
    return null
  }

  // Update usage info (async)
  prisma.oAuthToken
    .update({
      where: { id: token.id },
      data: {
        lastUsedAt: new Date(),
        lastIp:
          getHeader(event, 'x-forwarded-for')?.toString().split(',')[0] ||
          event.node.req.socket.remoteAddress
      },
      select: { id: true }
    })
    .catch((e) => console.error('Failed to update token usage:', e))

  return {
    user: token.user,
    scopes: token.scopes,
    appId: token.appId,
    isOfficialApp: Boolean(token.app?.isOfficial)
  }
}

const CONSENT_PATHS = ['/api/user/consent', '/api/user/onboarding-status']
const isConsentRequest = (event: H3Event) =>
  CONSENT_PATHS.includes((event.path || '').split('?')[0]!)

export interface RequireAuthOptions {
  /**
   * Whether OAuth bearer tokens are accepted without required scopes. Defaults to false.
   * Nonempty requiredScopes explicitly permit scoped OAuth access. Set false
   * to reject OAuth even with required scopes, or true to deliberately permit
   * OAuth without required scopes (e.g. scope-preserving websocket tokens).
   * 'official' permits only our own companion app, for actions that no
   * third-party app may take for an athlete. Required scopes still apply.
   */
  allowOAuth?: boolean | 'official'
}

/**
 * Unified auth guard that supports Session, API Key, and OAuth Bearer tokens.
 * @param event - H3 event
 * @param requiredScopes - Optional scopes for OAuth tokens (Sessions and API keys are assumed to have all scopes)
 * @param options - Optional settings; `allowOAuth: false` rejects OAuth bearer
 * tokens even when they would satisfy `requiredScopes`.
 */
export async function requireAuth(
  event: H3Event,
  requiredScopes?: string[],
  options?: RequireAuthOptions
) {
  const ensureActiveUser = (user: { deactivatedAt?: Date | null } | null) => {
    if (user?.deactivatedAt) {
      throw createError({
        statusCode: 403,
        message: 'Account deactivated'
      })
    }
  }

  // 1. Try Session (NuxtAuth) - Full access
  const session = await getServerSession(event)
  if ((session?.user as any)?.id) {
    const sessionUserId = (session!.user as any).id
    // Set by the session of this request when it acts as somebody else.
    const cachedFullUser = event.context?.[RESOLVED_FULL_USER_KEY] as User | undefined
    const user =
      cachedFullUser?.id === sessionUserId
        ? cachedFullUser
        : await prisma.user.findUnique({ where: { id: sessionUserId } })
    if (user) {
      ensureActiveUser(user)
      // Admin rights belong to the signed-in account, never to an act-as session.
      const effectiveUser = session?.user?.isCoaching ? { ...user, isAdmin: false } : user
      event.context.user = effectiveUser
      event.context.session = session
      event.context.authType = 'session'
      return effectiveUser
    }
  }

  // 2. Try API Key - Full access
  const apiKeyUser = await validateApiKey(event)
  if (apiKeyUser) {
    ensureActiveUser(apiKeyUser)
    event.context.user = apiKeyUser
    event.context.authType = 'api_key'
    return apiKeyUser
  }

  // 3. Try OAuth Bearer Token - Scoped access
  const grant = await validateOAuthToken(event)
  if (grant) {
    ensureActiveUser(grant.user)
    // The app may still ask for the health consent, which makes it an athlete account.
    if (!isConsentRequest(event)) rejectOfficialAppForDevelopers(grant.user, grant.isOfficialApp)
    if (
      options?.allowOAuth === false ||
      (options?.allowOAuth === 'official' && !grant.isOfficialApp) ||
      (!options?.allowOAuth && !requiredScopes?.length)
    ) {
      throw createError({
        statusCode: 403,
        message: 'OAuth bearer tokens are not accepted on this endpoint'
      })
    }
    // Check scopes if required
    if (requiredScopes && requiredScopes.length > 0) {
      const hasScopes = requiredScopes.every((s) => grant.scopes.includes(s))
      if (!hasScopes) {
        throw createError({
          statusCode: 403,
          message: `Insufficient permissions. Required scopes: ${requiredScopes.join(', ')}`
        })
      }
    }

    event.context.user = grant.user
    event.context.authType = 'oauth'
    event.context.oauthAppId = grant.appId
    event.context.isOfficialApp = grant.isOfficialApp
    event.context.oauthScopes = grant.scopes

    return grant.user
  }

  throw createError({
    statusCode: 401,
    message: 'Unauthorized'
  })
}

/**
 * Requires an authenticated admin session (Nuxt Auth).
 * Used for internal debug/diagnostic routes.
 */
export async function requireAdmin(event: H3Event) {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden'
    })
  }

  event.context.session = session
  return session
}
