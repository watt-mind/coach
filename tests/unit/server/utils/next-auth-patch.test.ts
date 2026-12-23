import { AuthHandler } from 'next-auth/core'
import GoogleProvider from 'next-auth/providers/google'
import { describe, expect, it } from 'vitest'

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

  it('builds callback URLs from the URL nuxt-auth passes', async () => {
    const response = await AuthHandler({ req: request('providers'), options })

    expect((response.body as any).google.callbackUrl).toBe(
      'https://coachwatts.com/api/auth/callback/google'
    )
  })

  it('uses secure cookie names on an HTTPS site', async () => {
    const response = await AuthHandler({ req: request('csrf'), options })

    expect(response.cookies?.map((cookie) => cookie.name)).toContain('__Host-next-auth.csrf-token')
  })
})
