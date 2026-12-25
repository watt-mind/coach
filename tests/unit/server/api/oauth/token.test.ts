import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', (event: any) => event.body)
vi.stubGlobal('setResponseStatus', vi.fn())
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  // @ts-expect-error test helper property
  error.statusCode = err.statusCode
  return error
})

const getAuthCode = vi.fn()
const deleteAuthCode = vi.fn()
const redeemAuthCode = vi.fn()
const verifyClient = vi.fn()
const rotateRefreshToken = vi.fn()

vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: {
    getAuthCode,
    deleteAuthCode,
    redeemAuthCode,
    verifyClient,
    rotateRefreshToken
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/oauth/token.post')
  return mod.default
}

describe('POST /api/oauth/token MCP resource binding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('requires matching resource for MCP authorization codes', async () => {
    const handler = await getHandler()
    const crypto = await import('node:crypto')
    const codeVerifier = 'test-verifier-123456789012345678901234567890'
    const challenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')

    getAuthCode.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      userId: 'user-1',
      redirectUri: 'http://127.0.0.1/cb',
      scopes: ['profile:read'],
      resource: 'https://app.coachwatts.com/mcp',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      app: { id: 'app-1', clientId: 'client-1', isPublicClient: true }
    })

    const result = await handler({
      body: {
        grant_type: 'authorization_code',
        code: 'code-1',
        client_id: 'client-1',
        code_verifier: codeVerifier,
        resource: 'https://app.coachwatts.com/api/mcp'
      }
    } as any)

    expect(result).toMatchObject({
      error: 'invalid_target'
    })
    expect(redeemAuthCode).not.toHaveBeenCalled()
  })

  it('issues MCP tokens when resource matches', async () => {
    const handler = await getHandler()
    getAuthCode.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      userId: 'user-1',
      redirectUri: 'http://127.0.0.1/cb',
      scopes: ['profile:read', 'offline_access'],
      resource: 'https://app.coachwatts.com/mcp',
      codeChallenge: 'abc',
      codeChallengeMethod: 'S256',
      app: { id: 'app-1', clientId: 'client-1', isPublicClient: true }
    })
    redeemAuthCode.mockResolvedValue({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      refreshTokenExpiresAt: new Date(Date.now() + 86400000),
      scopes: ['profile:read', 'offline_access'],
      resource: 'https://app.coachwatts.com/mcp'
    })

    const crypto = await import('node:crypto')
    const codeVerifier = 'verifier-value'
    const challenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')

    getAuthCode.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      userId: 'user-1',
      redirectUri: 'http://127.0.0.1/cb',
      scopes: ['profile:read', 'offline_access'],
      resource: 'https://app.coachwatts.com/mcp',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      app: { id: 'app-1', clientId: 'client-1', isPublicClient: true }
    })

    const result = await handler({
      body: {
        grant_type: 'authorization_code',
        code: 'code-1',
        client_id: 'client-1',
        code_verifier: codeVerifier,
        resource: 'https://app.coachwatts.com/mcp'
      }
    } as any)

    expect(redeemAuthCode).toHaveBeenCalledWith('code-1', {
      appId: 'app-1',
      userId: 'user-1',
      scopes: ['profile:read', 'offline_access'],
      resource: 'https://app.coachwatts.com/mcp',
      includeRefreshToken: true
    })
    expect(result).toMatchObject({
      access_token: 'access-1',
      resource: 'https://app.coachwatts.com/mcp'
    })
  })

  it.each([
    { isMcp: false, offlineAccess: false },
    { isMcp: false, offlineAccess: true },
    { isMcp: true, offlineAccess: false },
    { isMcp: true, offlineAccess: true }
  ])(
    'gates refresh tokens on offline_access (MCP: $isMcp, scope: $offlineAccess)',
    async ({ isMcp, offlineAccess }) => {
      const handler = await getHandler()
      const scopes = offlineAccess ? ['profile:read', 'offline_access'] : ['profile:read']
      const resource = isMcp ? 'https://app.coachwatts.com/mcp' : undefined
      const crypto = await import('node:crypto')
      const codeVerifier = 'verifier-value'
      const challenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')
      getAuthCode.mockResolvedValue({
        expiresAt: new Date(Date.now() + 60_000),
        userId: 'user-1',
        redirectUri: 'http://127.0.0.1/cb',
        scopes,
        resource,
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        app: {
          id: 'app-1',
          clientId: 'client-1',
          isPublicClient: true,
          createdAt: new Date('2027-01-01T00:00:00Z')
        }
      })
      // MCP token records can retain an expiry even when no refresh token was issued.
      redeemAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: offlineAccess ? 'refresh-1' : null,
        refreshTokenExpiresAt: new Date(Date.now() + 86_400_000),
        scopes,
        resource
      })

      const result = await handler({
        body: {
          grant_type: 'authorization_code',
          code: 'code-1',
          client_id: 'client-1',
          code_verifier: codeVerifier,
          resource
        }
      } as any)

      expect(redeemAuthCode).toHaveBeenCalledWith('code-1', {
        appId: 'app-1',
        userId: 'user-1',
        scopes,
        resource,
        includeRefreshToken: offlineAccess
      })
      expect(deleteAuthCode).not.toHaveBeenCalled()
      const serialized = JSON.parse(JSON.stringify(result))
      expect(serialized).toMatchObject({
        access_token: 'access-1',
        token_type: 'Bearer',
        scope: scopes.join(' ')
      })
      if (isMcp) expect(serialized.resource).toBe(resource)
      if (offlineAccess) {
        expect(serialized.refresh_token).toBe('refresh-1')
        expect(serialized.refresh_token_expires_in).toBeGreaterThan(86_390)
        expect(serialized.refresh_token_expires_in).toBeLessThanOrEqual(86_400)
      } else {
        expect(serialized).not.toHaveProperty('refresh_token')
        expect(serialized).not.toHaveProperty('refresh_token_expires_in')
      }
    }
  )

  it.each([
    { codeChallenge: null, codeChallengeMethod: 'S256' },
    { codeChallenge: 'verifier', codeChallengeMethod: 'plain' }
  ])('rejects public client codes without S256 PKCE: %j', async (pkce) => {
    getAuthCode.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      userId: 'user-1',
      redirectUri: 'http://127.0.0.1/cb',
      scopes: ['profile:read'],
      ...pkce,
      app: { id: 'app-1', clientId: 'client-1', isPublicClient: true }
    })

    const result = await (
      await getHandler()
    )({
      body: {
        grant_type: 'authorization_code',
        code: 'code-1',
        client_id: 'client-1',
        code_verifier: 'verifier'
      }
    } as any)

    expect(result).toMatchObject({ error: 'invalid_grant' })
    expect(redeemAuthCode).not.toHaveBeenCalled()
  })

  it('still redeems confidential client codes with a secret and no PKCE', async () => {
    getAuthCode.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      userId: 'user-1',
      redirectUri: 'https://example.com/cb',
      scopes: ['profile:read'],
      codeChallenge: null,
      codeChallengeMethod: 'S256',
      app: { id: 'app-1', clientId: 'client-1', isPublicClient: false }
    })
    verifyClient.mockResolvedValue({ id: 'app-1' })
    redeemAuthCode.mockResolvedValue({
      accessToken: 'access-1',
      refreshToken: null,
      refreshTokenExpiresAt: null,
      scopes: ['profile:read']
    })

    const result = await (
      await getHandler()
    )({
      body: {
        grant_type: 'authorization_code',
        code: 'code-1',
        client_id: 'client-1',
        client_secret: 'secret'
      }
    } as any)

    expect(result).toMatchObject({ access_token: 'access-1' })
  })

  it.each([
    { isMcp: false, includeRefreshToken: true },
    { isMcp: true, includeRefreshToken: false }
  ])(
    'without offline_access, an app from before the requirement gets a refresh token: $includeRefreshToken (MCP: $isMcp)',
    async ({ isMcp, includeRefreshToken }) => {
      const handler = await getHandler()
      const resource = isMcp ? 'https://app.coachwatts.com/mcp' : undefined
      const crypto = await import('node:crypto')
      const codeVerifier = 'verifier-value'
      getAuthCode.mockResolvedValue({
        expiresAt: new Date(Date.now() + 60_000),
        userId: 'user-1',
        redirectUri: 'http://127.0.0.1/cb',
        scopes: ['health:write'],
        resource,
        codeChallenge: crypto.createHash('sha256').update(codeVerifier).digest('base64url'),
        codeChallengeMethod: 'S256',
        app: {
          id: 'app-1',
          clientId: 'client-1',
          isPublicClient: true,
          createdAt: new Date('2026-12-31T23:59:59Z')
        }
      })
      redeemAuthCode.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: includeRefreshToken ? 'refresh-1' : null,
        refreshTokenExpiresAt: null,
        scopes: ['health:write'],
        resource
      })

      const result: any = await handler({
        body: {
          grant_type: 'authorization_code',
          code: 'code-1',
          client_id: 'client-1',
          code_verifier: codeVerifier,
          resource
        }
      } as any)

      expect(redeemAuthCode).toHaveBeenCalledWith(
        'code-1',
        expect.objectContaining({ includeRefreshToken })
      )
      expect(result.refresh_token).toBe(includeRefreshToken ? 'refresh-1' : undefined)
    }
  )

  it.each([['invalid_grant'], ['invalid_client']])(
    'answers a refresh rejected as %s with that error',
    async (oauthError) => {
      const handler = await getHandler()
      rotateRefreshToken.mockRejectedValue(Object.assign(new Error('Rejected'), { oauthError }))

      await expect(
        handler({
          body: { grant_type: 'refresh_token', refresh_token: 'refresh-1', client_id: 'client-1' }
        } as any)
      ).resolves.toEqual({ error: oauthError, error_description: 'Rejected' })
    }
  )

  it('does not report a failure of the server as a rejected grant', async () => {
    const handler = await getHandler()
    rotateRefreshToken.mockRejectedValue(new Error('Database unavailable'))

    await expect(
      handler({
        body: { grant_type: 'refresh_token', refresh_token: 'refresh-1', client_id: 'client-1' }
      } as any)
    ).rejects.toThrow('Database unavailable')
  })

  it('passes resource through refresh grant', async () => {
    const handler = await getHandler()
    rotateRefreshToken.mockResolvedValue({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      refreshTokenExpiresAt: new Date(Date.now() + 86400000),
      scopes: ['profile:read'],
      resource: 'https://app.coachwatts.com/mcp'
    })

    const result = await handler({
      body: {
        grant_type: 'refresh_token',
        refresh_token: 'refresh-1',
        client_id: 'client-1',
        resource: 'https://app.coachwatts.com/mcp'
      }
    } as any)

    expect(rotateRefreshToken).toHaveBeenCalledWith('refresh-1', {
      clientId: 'client-1',
      clientAuthenticated: false,
      resource: 'https://app.coachwatts.com/mcp'
    })
    expect(result).toMatchObject({ access_token: 'access-2' })
  })
})
