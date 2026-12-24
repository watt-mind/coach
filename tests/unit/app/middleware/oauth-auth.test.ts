// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import guestMiddleware from '~/middleware/guest'
import oauthAuthMiddleware from '~/middleware/oauth-auth'
import onboardingMiddleware from '~/middleware/onboarding.global'

const { navigateTo, toastAdd, auth } = vi.hoisted(() => ({
  navigateTo: vi.fn((to: unknown) => to),
  toastAdd: vi.fn(),
  auth: {
    status: { value: '' },
    data: { value: null as any },
    getSession: vi.fn(),
    signOut: vi.fn()
  }
}))

mockNuxtImport('navigateTo', () => navigateTo)
mockNuxtImport('useAppTranslate', () => () => ({ t: (key: string) => key }))
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useAuth', () => () => auth)

const DEACTIVATED_LOGIN = '/login?error=deactivated'

function route(fullPath: string) {
  const url = new URL(fullPath, 'http://localhost')
  return { path: url.pathname, fullPath, query: Object.fromEntries(url.searchParams) } as any
}

const run = (middleware: any, fullPath: string) => middleware(route(fullPath), route('/'))

function signIn(user: object) {
  auth.status.value = 'authenticated'
  auth.data.value = { user: { termsAcceptedAt: '2024-01-01T00:00:00.000Z', ...user } }
}

const failures: [string, () => unknown][] = [
  ['rejects', () => Promise.reject(new Error('sign-out failed'))],
  [
    'throws',
    () => {
      throw new Error('sign-out failed')
    }
  ]
]

beforeEach(() => {
  vi.clearAllMocks()
  auth.getSession.mockResolvedValue(null)
  auth.signOut.mockReset().mockResolvedValue(undefined)
})

describe('prompt=login on the OAuth page (CW-372)', () => {
  beforeEach(() => signIn({}))

  it('signs out and comes back without the prompt', async () => {
    await run(oauthAuthMiddleware, '/oauth/authorize?prompt=login&client_id=x')

    expect(auth.signOut).toHaveBeenCalledWith({ callbackUrl: '/oauth/authorize?client_id=x' })
    expect(navigateTo).not.toHaveBeenCalled()
  })

  it.each(failures)('offers the account choice when sign-out %s', async (_, signOut) => {
    auth.signOut.mockImplementation(signOut)

    const target = await run(oauthAuthMiddleware, '/oauth/authorize?prompt=login&client_id=x')

    expect(target).toBe(
      `/oauth/login?callbackUrl=${encodeURIComponent('/oauth/authorize?client_id=x')}`
    )
  })
})

describe('deactivated accounts (CW-372)', () => {
  beforeEach(() => signIn({ deactivatedAt: '2024-06-01T00:00:00.000Z' }))

  it.each([
    ['oauth-auth', oauthAuthMiddleware, '/oauth/authorize?client_id=x'],
    ['onboarding.global', onboardingMiddleware, '/dashboard'],
    ['guest', guestMiddleware, '/login']
  ])('%s signs them out', async (_, middleware, path) => {
    await run(middleware, path)

    expect(auth.signOut).toHaveBeenCalledWith({ callbackUrl: DEACTIVATED_LOGIN })
    expect(navigateTo).not.toHaveBeenCalled()
  })

  it.each(failures)('reach a sign-in page that renders when sign-out %s', async (_, signOut) => {
    auth.signOut.mockImplementation(signOut)

    expect(await run(oauthAuthMiddleware, '/oauth/authorize?client_id=x')).toBe(DEACTIVATED_LOGIN)
    expect(await run(onboardingMiddleware, '/oauth/authorize')).toBe(DEACTIVATED_LOGIN)
    expect(auth.signOut).toHaveBeenCalledTimes(2)

    // The destination: no redirect and no further sign-out, so no loop.
    expect(await run(onboardingMiddleware, DEACTIVATED_LOGIN)).toBeUndefined()
    expect(await run(guestMiddleware, DEACTIVATED_LOGIN)).toBeUndefined()
    expect(auth.signOut).toHaveBeenCalledTimes(2)
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })
})

describe('guest middleware for an app sign-in that failed (CW-1214)', () => {
  it('goes to the sign-in page of the app when a session is still open', async () => {
    signIn({})
    const authorize = '/api/oauth/authorize?client_id=app'
    const callbackUrl = encodeURIComponent(`https://coachwatts.com${authorize}`)
    await run(guestMiddleware, `/login?error=OAuthCallback&callbackUrl=${callbackUrl}`)
    expect(navigateTo).toHaveBeenCalledWith({
      path: '/oauth/login',
      query: { error: 'OAuthCallback', callbackUrl: authorize }
    })
  })

  it('goes to the dashboard otherwise', async () => {
    signIn({})
    await run(guestMiddleware, '/login?callbackUrl=%2Fworkouts')
    expect(navigateTo).toHaveBeenCalledWith('/dashboard')
  })
})
