import { prisma } from '../db'
import { CURSOR_MCP_APP_NAME, CURSOR_MCP_REDIRECT_URIS } from './cursor-mcp-client'
import { validateRedirectUri, validateRedirectUris } from './redirect-uri'
import { oauthRepository } from '../repositories/oauthRepository'

function isLoopbackCallback(uri: string): boolean {
  try {
    const parsed = new URL(uri)
    const hostname = parsed.hostname
    return (
      parsed.protocol === 'http:' &&
      (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') &&
      parsed.pathname.endsWith('/callback')
    )
  } catch {
    return false
  }
}

export function isCursorCompatibleDcrRequest(redirectUris: string[]): boolean {
  if (!redirectUris.length) return false
  const canonical = new Set<string>(CURSOR_MCP_REDIRECT_URIS)
  return redirectUris.every((uri) => canonical.has(uri) || isLoopbackCallback(uri))
}

/**
 * Whether an authorization request may use this redirect URI. Apps are limited to
 * their stored URIs; the shared Cursor client also accepts loopback callbacks,
 * because native clients pick the port at runtime (RFC 8252 section 7.3).
 */
export function isRedirectUriAllowed(
  app: { name: string; isPublicClient: boolean; redirectUris: string[] },
  redirectUri: string
): boolean {
  if (app.redirectUris.includes(redirectUri)) return true
  if (app.name !== CURSOR_MCP_APP_NAME || !app.isPublicClient) return false
  if (!isLoopbackCallback(redirectUri)) return false

  try {
    validateRedirectUri(redirectUri)
    return true
  } catch {
    return false
  }
}

export async function resolveMcpDcrOwnerId(options: {
  ownerUserId?: string
  ownerEmail?: string
}): Promise<string | null> {
  if (options.ownerUserId) {
    return options.ownerUserId
  }

  if (options.ownerEmail) {
    const user = await prisma.user.findUnique({
      where: { email: options.ownerEmail },
      select: { id: true }
    })
    if (user) return user.id
  }

  const admin = await prisma.user.findFirst({
    where: { isAdmin: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true }
  })
  return admin?.id ?? null
}

export async function findOrCreateCursorMcpApp(options: {
  ownerId: string
  redirectUris: string[]
}) {
  const redirectUris = validateRedirectUris(options.redirectUris)

  const existing = await prisma.oAuthApp.findFirst({
    where: {
      name: CURSOR_MCP_APP_NAME,
      isPublicClient: true
    },
    orderBy: { createdAt: 'asc' },
    select: {
      clientId: true,
      name: true,
      redirectUris: true,
      createdAt: true,
      registrationType: true,
      isPublicClient: true
    }
  })

  // The shared row keeps only the canonical URIs. Loopback callbacks are matched at
  // authorization time, so the response echoes the caller's URIs without storing them.
  const app =
    existing ??
    (await oauthRepository.createPublicMcpClient({
      ownerId: options.ownerId,
      name: CURSOR_MCP_APP_NAME,
      redirectUris: [...CURSOR_MCP_REDIRECT_URIS],
      homepageUrl: 'https://cursor.com',
      registrationType: 'dcr'
    }))

  return { ...app, redirectUris }
}

export function serializeDcrRegistrationResponse(app: {
  clientId: string
  name: string
  redirectUris: string[]
  createdAt: Date
}) {
  return {
    client_id: app.clientId,
    client_id_issued_at: Math.floor(app.createdAt.getTime() / 1000),
    client_name: app.name,
    redirect_uris: app.redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code']
  }
}
