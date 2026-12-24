import { AuthHandler } from 'next-auth/core'
import GoogleProvider from 'next-auth/providers/google'
import { afterEach, describe, expect, it, vi } from 'vitest'

// @sidebase/nuxt-auth passes the public site URL to next-auth as `req.host`.
// next-auth ignores it since 4.22, so patches/next-auth@*.patch restores it.
// If an upgrade drops the patch, OAuth callbacks point at localhost and HTTPS
// sites look for the wrong session cookie name, which signs everyone out.
describe('patched next-auth', () => {
  const Google = (GoogleProvider as any).default ?? GoogleProvider
  const options: any = {
    secret: 'test-secret',
    providers: [Google({ clientId: 'id', clientSecret: 'secret' })]
  }
  const request = (action: string): any => ({
    action,
    method: 'GET',
    host: 'https://coachwatts.com/api/auth',
    headers: { host: '127.0.0.1:3000' },
    cookies: {}
  })

  afterEach(() => vi.unstubAllEnvs())

  it('builds callback URLs from the URL nuxt-auth passes', async () => {
    const response = await AuthHandler({ req: request('providers'), options })

    expect((response.body as any).google.callbackUrl).toBe(
      'https://coachwatts.com/api/auth/callback/google'
    )
  })

  it('does not let forwarded headers replace that URL', async () => {
    vi.stubEnv('AUTH_TRUST_HOST', '1')
    const req = request('providers')
    req.headers = { ...req.headers, 'x-forwarded-host': 'evil.example' }
    const response = await AuthHandler({ req, options })

    expect((response.body as any).google.callbackUrl).toBe(
      'https://coachwatts.com/api/auth/callback/google'
    )
  })

  it('reads the existing secure session cookie on an HTTPS site', async () => {
    const expires = new Date(Date.now() + 86_400_000)
    const getSessionAndUser = vi.fn(async (sessionToken: string) => ({
      session: { sessionToken, userId: 'user-1', expires },
      user: { id: 'user-1', email: 'athlete@example.com', emailVerified: null }
    }))
    const req = request('session')
    req.cookies = { '__Secure-next-auth.session-token': 'existing-token' }
    const response = await AuthHandler({
      req,
      options: {
        ...options,
        adapter: { getSessionAndUser, updateSession: vi.fn() },
        session: { strategy: 'database' }
      }
    })

    expect(getSessionAndUser).toHaveBeenCalledWith('existing-token')
    expect((response.body as any).user.email).toBe('athlete@example.com')
  })
})
