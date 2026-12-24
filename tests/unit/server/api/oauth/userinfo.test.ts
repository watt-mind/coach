import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getHeader', (event: any, name: string) => {
  const headers = event?.headers || event?.node?.req?.headers || {}
  return headers[name] || headers[name.toLowerCase()]
})
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  // @ts-expect-error test helper property
  error.statusCode = err.statusCode
  return error
})

const getAccessToken = vi.fn()
const oAuthTokenUpdate = vi.fn().mockResolvedValue({})

vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: {
    getAccessToken: (...args: unknown[]) => getAccessToken(...args)
  }
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    oAuthToken: {
      update: (...args: unknown[]) => oAuthTokenUpdate(...args)
    }
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/oauth/userinfo.get')
  return mod.default
}

describe('GET /api/oauth/userinfo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects a pre-existing bearer token after account deactivation with 403', async () => {
    getAccessToken.mockResolvedValue({
      id: 'token-1',
      scopes: ['profile:read'],
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      user: {
        id: 'user-1',
        name: 'Deactivated User',
        email: 'deactivated@example.com',
        image: null,
        ftp: 250,
        weight: 70,
        deactivatedAt: new Date('2026-07-01T00:00:00.000Z')
      }
    })

    const handler = await getHandler()

    await expect(
      handler({
        headers: { Authorization: 'Bearer stale-access-token' },
        node: { req: { socket: { remoteAddress: '127.0.0.1' } } }
      } as any)
    ).rejects.toMatchObject({
      message: 'Account deactivated',
      statusCode: 403
    })

    expect(oAuthTokenUpdate).not.toHaveBeenCalled()
  })

  describe('email', () => {
    const request = async (appId: string, createdAt: string, scopes: string[]) => {
      getAccessToken.mockResolvedValue({
        id: 'token-1',
        appId,
        app: { id: appId, createdAt: new Date(createdAt) },
        scopes,
        accessTokenExpiresAt: new Date(Date.now() + 60_000),
        user: {
          id: 'user-1',
          name: 'Active User',
          email: 'active@example.com',
          image: null,
          ftp: 250,
          weight: 70,
          deactivatedAt: null
        }
      })
      const handler = await getHandler()
      return handler({
        headers: { Authorization: 'Bearer active-access-token' },
        node: { req: { socket: { remoteAddress: '127.0.0.1' } } }
      } as any)
    }
    const before = '2026-12-24T23:59:59.999Z'
    const after = '2026-12-25T00:00:00.000Z'
    const basic = { sub: 'user-1', name: 'Active User', picture: null }
    const full = { ...basic, email: 'active@example.com', ftp: 250, weight: 70 }

    it.each([
      ['older', before],
      ['newer', after]
    ])('is returned to an %s app with profile:read', async (name, createdAt) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

      expect(await request(`${name}-with-scope`, createdAt, ['profile:read'])).toEqual(full)
      expect(warn).not.toHaveBeenCalled()
      expect(oAuthTokenUpdate).toHaveBeenCalled()
    })

    it('is left out for a newer app without profile:read', async () => {
      expect(await request('newer-app', after, ['workout:read'])).toEqual(basic)
    })

    it('is still returned to an older app without profile:read, with one warning', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

      for (let i = 0; i < 2; i++) {
        expect(await request('older-app', before, ['openid'])).toEqual({
          ...basic,
          email: 'active@example.com'
        })
      }

      expect(warn).toHaveBeenCalledTimes(1)
      const logged = JSON.stringify(warn.mock.calls)
      expect(logged).toContain('older-app')
      expect(logged).not.toMatch(/active@example|Active User|user-1/)
    })
  })

  it('rejects missing Authorization header with 401', async () => {
    const handler = await getHandler()

    await expect(handler({ headers: {} } as any)).rejects.toMatchObject({
      message: 'Missing or invalid Authorization header',
      statusCode: 401
    })
  })
})
