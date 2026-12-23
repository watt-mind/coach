import { createRequire } from 'node:module'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  accountNotLinkedPath,
  decideUnlinkedSignIn,
  provesAccountOwnership
} from '../../../../server/utils/auth-account-linking'

const h = vi.hoisted(() => ({
  options: null as any,
  event: null as any,
  prisma: {
    account: {
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    session: { findUnique: vi.fn(), deleteMany: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    oAuthAuthCode: { deleteMany: vi.fn() },
    oAuthToken: { deleteMany: vi.fn() },
    apiKey: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
    integration: { findUnique: vi.fn(), upsert: vi.fn() }
  },
  adapter: {
    getUserByAccount: vi.fn(),
    getUserByEmail: vi.fn(),
    getSessionAndUser: vi.fn(),
    createUser: vi.fn(),
    linkAccount: vi.fn(),
    createSession: vi.fn(),
    deleteSession: vi.fn()
  }
}))

vi.mock('#auth', () => ({
  NuxtAuthHandler: (options: any) => {
    h.options = options
    return () => null
  }
}))
vi.mock('nitropack/runtime', () => ({
  useEvent: () => {
    if (!h.event) throw new Error('no event')
    return h.event
  }
}))
// The server build sees these CommonJS modules one `default` deeper than vitest does.
vi.mock('next-auth/providers/google', () => ({ default: { default: (o: any) => o } }))
vi.mock('next-auth/providers/strava', () => ({ default: { default: (o: any) => o } }))
vi.mock('next-auth/providers/apple', () => ({ default: { default: (o: any) => o } }))
vi.mock('@next-auth/prisma-adapter', () => ({ PrismaAdapter: () => ({ ...h.adapter }) }))
vi.mock('../../../../server/utils/db', () => ({ prisma: h.prisma }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../server/utils/product-analytics', () => ({ recordAccountCreated: vi.fn() }))
vi.mock('../../../../server/utils/referrals', () => ({ attributeReferralFromEvent: vi.fn() }))
vi.mock('../../../../server/utils/deferred-provider-ingest', () => ({
  triggerInitialProviderIngest: vi.fn(),
  userHasHealthConsent: vi.fn().mockResolvedValue(false)
}))

const active = { id: 'user-1', deactivatedAt: null }
const deactivated = { id: 'user-1', deactivatedAt: new Date() }
const base = {
  provider: 'intervals',
  providerAccountId: 'i42',
  email: 'athlete@example.com',
  sessionUser: null,
  emailUser: active,
  integrationUserId: null
}
const eventWith = (cookies: Record<string, string> = {}): any => ({
  context: {},
  headers: new Headers(),
  node: {
    req: {
      headers: {
        cookie: Object.entries(cookies)
          .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
          .join('; ')
      }
    }
  }
})

describe('decideUnlinkedSignIn', () => {
  it.each([
    ['intervals, email in use', {}, 'refuse'],
    ['strava, email in use', { provider: 'strava' }, 'refuse'],
    ['a verified claim from strava', { provider: 'strava', emailVerified: true }, 'refuse'],
    ['matching integration', { integrationUserId: 'user-1' }, 'allow'],
    ['integration of another user', { integrationUserId: 'user-2' }, 'refuse'],
    ['unknown email', { emailUser: null }, 'allow'],
    ['no email', { email: null, emailUser: null }, 'allow'],
    ['own placeholder email', { email: 'i42@intervals.coachwatts.com' }, 'allow'],
    ['placeholder of another id', { email: 'i43@intervals.coachwatts.com' }, 'refuse'],
    ['placeholder of another provider', { email: 'i42@strava.coachwatts.com' }, 'refuse'],
    ['signed in', { sessionUser: { deactivatedAt: null } }, 'allow-with-session'],
    ['signed in, deactivated', { sessionUser: { deactivatedAt: new Date() } }, 'deactivated'],
    ['deactivated email user', { emailUser: deactivated }, 'deactivated'],
    ['google verified', { provider: 'google', emailVerified: true }, 'allow'],
    ['google unverified', { provider: 'google', emailVerified: false }, 'refuse'],
    ['google without the claim', { provider: 'google' }, 'refuse'],
    ['google with a text claim', { provider: 'google', emailVerified: 'true' }, 'refuse'],
    ['apple verified', { provider: 'apple', emailVerified: 'true' }, 'allow'],
    ['apple without the claim', { provider: 'apple' }, 'allow'],
    ['apple unverified', { provider: 'apple', emailVerified: false }, 'refuse'],
    ['apple unverified as text', { provider: 'apple', emailVerified: 'false' }, 'refuse']
  ])('%s', (_name, override, expected) => {
    expect(decideUnlinkedSignIn({ ...base, ...(override as any) })).toBe(expected)
  })
})

describe('provesAccountOwnership', () => {
  it.each([
    ['intervals', null, null, false],
    ['intervals', 'ACTIVITY:READ', null, true],
    ['intervals', null, 'refresh', true],
    ['strava', null, null, true]
  ])('%s with scope %s and refresh token %s', (provider, scope, refreshToken, expected) => {
    expect(provesAccountOwnership({ provider, scope, refreshToken })).toBe(expected)
  })
})

describe('accountNotLinkedPath', () => {
  const plain = '/login?error=OAuthAccountNotLinked'

  it('keeps the place the sign-in was started for', () => {
    const target = '/api/oauth/authorize?client_id=app&state=s'
    const event = eventWith({
      '__Secure-next-auth.callback-url': `https://coachwatts.com${target}`
    })
    expect(accountNotLinkedPath(event)).toBe(`${plain}&callbackUrl=${encodeURIComponent(target)}`)
  })

  it('keeps an invitation', () => {
    const event = eventWith({
      'next-auth.callback-url': 'https://coachwatts.com/join/ABC123?accept=1'
    })
    expect(accountNotLinkedPath(event)).toBe(
      `${plain}&callbackUrl=${encodeURIComponent('/join/ABC123?accept=1')}`
    )
  })

  it.each(['https://coachwatts.com', 'https://coachwatts.com/login?x=1', 'https://a.example//b'])(
    'drops %s',
    (value) => {
      expect(accountNotLinkedPath(eventWith({ 'next-auth.callback-url': value }))).toBe(plain)
    }
  )
})

// Runs the installed (patched) next-auth callback route with our real options.
describe('provider callback', () => {
  const require = createRequire(import.meta.url)
  const core = path.resolve(process.cwd(), 'node_modules/next-auth/core')
  let oauthResult: any
  let callback: (params: any) => Promise<any>

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    h.event = eventWith()
    h.prisma.account.count.mockResolvedValue(2)
    for (const model of [h.prisma.account, h.prisma.session, h.prisma.user, h.prisma.integration]) {
      model.findUnique.mockResolvedValue(null)
    }
    h.prisma.$transaction.mockImplementation((run: any) => run(h.prisma))
    h.prisma.user.updateMany.mockResolvedValue({ count: 0 })
    h.adapter.getUserByAccount.mockResolvedValue(null)
    h.adapter.getUserByEmail.mockResolvedValue(null)
    h.adapter.getSessionAndUser.mockResolvedValue(null)
    h.adapter.createUser.mockImplementation(async (user: any) => ({ ...user, id: 'new-user' }))
    h.adapter.createSession.mockImplementation(async (session: any) => session)

    await import('../../../../server/api/auth/[...]')
    const oauthPath = require.resolve(path.join(core, 'lib/oauth/callback.js'))
    require(oauthPath)
    require.cache[oauthPath]!.exports = { default: async () => oauthResult, __esModule: true }
    callback = require(path.join(core, 'routes/callback.js')).default
  })

  function signIn(provider: string, options: { email?: string; raw?: any; session?: string } = {}) {
    const email = options.email ?? 'athlete@example.com'
    oauthResult = {
      profile: { id: '42', name: 'A', email },
      account: { provider, type: 'oauth', providerAccountId: '42', access_token: 't' },
      OAuthProfile: { email, ...options.raw },
      cookies: []
    }
    return callback({
      method: 'GET',
      query: {},
      headers: {},
      cookies: {},
      sessionStore: { value: options.session },
      options: {
        ...h.options,
        provider: { id: provider, type: 'oauth', allowDangerousEmailAccountLinking: true },
        url: 'https://coachwatts.com/api/auth',
        callbackUrl: '/dashboard',
        jwt: {},
        session: { strategy: 'database', maxAge: 60, generateSessionToken: () => 'new-session' },
        cookies: { sessionToken: { name: 'session', options: {} } },
        logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn() }
      }
    })
  }
  const emailInUse = (user: any = active) => {
    h.prisma.user.findUnique.mockResolvedValue(user)
    h.adapter.getUserByEmail.mockResolvedValue({ ...user, email: 'athlete@example.com' })
  }

  it.each(['intervals', 'strava'])('creates nothing for a refused %s sign-in', async (provider) => {
    emailInUse()
    const result = await signIn(provider)
    expect(result.redirect).toBe('/login?error=OAuthAccountNotLinked')
    expect(h.adapter.linkAccount).not.toHaveBeenCalled()
    expect(h.adapter.createSession).not.toHaveBeenCalled()
  })

  it.each(['apple', 'google', 'intervals', 'strava'])(
    'signs in an already linked %s account whatever its email',
    async (provider) => {
      emailInUse({ id: 'someone-else', deactivatedAt: null })
      h.prisma.account.findUnique.mockResolvedValue({ user: { deactivatedAt: null } })
      h.adapter.getUserByAccount.mockResolvedValue({ id: 'user-1', email: 'old@example.com' })
      const result = await signIn(provider, { raw: { email_verified: false } })
      expect(result.redirect).toBe('/dashboard')
      expect(h.adapter.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-1' })
      )
    }
  )

  it('links an athlete who connected the provider in settings', async () => {
    emailInUse()
    h.prisma.integration.findUnique.mockResolvedValue({
      userId: 'user-1',
      provider: 'intervals',
      scope: 'ACTIVITY:READ',
      refreshToken: null
    })
    expect((await signIn('intervals')).redirect).toBe('/dashboard')
    expect(h.adapter.linkAccount).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' })
    )
  })

  it.each([
    ['whose email is in use', true],
    ['whose email is unknown', false]
  ])('refuses an athlete connected with an API key %s', async (_name, inUse) => {
    if (inUse) emailInUse()
    h.prisma.integration.findUnique.mockResolvedValue({
      userId: 'user-1',
      provider: 'intervals',
      scope: null,
      refreshToken: null
    })
    expect((await signIn('intervals')).redirect).toContain('OAuthAccountNotLinked')
    expect(h.adapter.linkAccount).not.toHaveBeenCalled()
    expect(h.adapter.createUser).not.toHaveBeenCalled()
  })

  it('creates an account for an unknown email', async () => {
    expect((await signIn('strava')).redirect).toBe('/dashboard')
    expect(h.adapter.createUser).toHaveBeenCalled()
  })

  it.each(['linked', 'email'])('reports a deactivated account (%s)', async (kind) => {
    emailInUse(deactivated)
    if (kind === 'linked') {
      h.prisma.account.findUnique.mockResolvedValue({ user: deactivated })
      h.adapter.getUserByAccount.mockResolvedValue({ id: 'user-1' })
    }
    expect((await signIn('intervals')).redirect).toBe('/login?error=deactivated')
  })

  describe('with a session cookie', () => {
    beforeEach(() => {
      emailInUse({ id: 'other-user', deactivatedAt: null })
      h.event = eventWith({ '__Secure-next-auth.session-token': 'current' })
    })
    const session = (expires: number) =>
      h.prisma.session.findUnique.mockResolvedValue({
        expires: new Date(Date.now() + expires),
        user: { deactivatedAt: null }
      })

    it('links to the signed-in user', async () => {
      session(60_000)
      h.adapter.getSessionAndUser.mockResolvedValue({
        session: { sessionToken: 'current', expires: new Date() },
        user: { id: 'user-1' }
      })
      expect((await signIn('intervals', { session: 'current' })).redirect).toBe('/dashboard')
      expect(h.adapter.linkAccount).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-1' })
      )
    })

    it('does not fall back to the email when next-auth sees no session', async () => {
      session(60_000)
      const result = await signIn('intervals')
      expect(result.redirect).toContain('error=OAuthAccountNotLinked')
      expect(h.adapter.linkAccount).not.toHaveBeenCalled()
      expect(h.adapter.createSession).not.toHaveBeenCalled()
    })

    it('ignores an expired session', async () => {
      session(-1)
      expect((await signIn('intervals')).redirect).toBe('/login?error=OAuthAccountNotLinked')
    })
  })

  describe('email ownership (CW-1147)', () => {
    const resets = () => [
      h.prisma.account.updateMany,
      h.prisma.session.deleteMany,
      h.prisma.oAuthAuthCode.deleteMany,
      h.prisma.oAuthToken.deleteMany,
      h.prisma.apiKey.deleteMany
    ]
    /** The user row, as far as the conditional updates of the confirmation see it. */
    const userIs = (emailOwnershipConfirmed: boolean | null) => {
      const row = { id: 'user-1', email: 'athlete@example.com', emailOwnershipConfirmed }
      h.prisma.user.updateMany.mockImplementation(async ({ where, data }: any) => {
        if (!Object.entries(where).every(([key, value]) => (row as any)[key] === value)) {
          return { count: 0 }
        }
        Object.assign(row, data)
        return { count: 1 }
      })
      return row
    }
    const google = { raw: { email_verified: true } }

    it.each([
      ['intervals', 'athlete@example.com', {}, false],
      ['strava', '42@strava.coachwatts.com', {}, true],
      ['google', 'athlete@example.com', { email_verified: true }, true],
      ['google', 'athlete@example.com', {}, false],
      ['apple', 'athlete@example.com', {}, true]
    ])('records it for a new %s account with %s', async (provider, email, raw, expected) => {
      await signIn(provider, { email, raw })
      expect(h.adapter.createUser).toHaveBeenCalledWith(
        expect.objectContaining({ email, emailOwnershipConfirmed: expected })
      )
    })

    it('asks to connect earlier methods again once the owner of the address signs in', async () => {
      const row = userIs(false)
      emailInUse()

      expect((await signIn('google', google)).redirect).toBe('/dashboard')

      for (const reset of resets()) {
        expect(reset).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ where: { userId: 'user-1' } })
        )
      }
      // The new method is added after the earlier ones were marked, and gets a new session.
      expect(h.prisma.account.create.mock.invocationCallOrder[0]!).toBeGreaterThan(
        h.prisma.account.updateMany.mock.invocationCallOrder[0]!
      )
      expect(h.adapter.createSession.mock.invocationCallOrder[0]!).toBeGreaterThan(
        h.prisma.session.deleteMany.mock.invocationCallOrder[0]!
      )
      expect(row.emailOwnershipConfirmed).toBe(true)
    })

    it.each([null, true])('ends nothing for an account with the state %s', async (state) => {
      const row = userIs(state)
      emailInUse()

      expect((await signIn('google', google)).redirect).toBe('/dashboard')

      expect(h.prisma.account.create).toHaveBeenCalledTimes(1)
      for (const reset of resets()) expect(reset).not.toHaveBeenCalled()
      expect(row.emailOwnershipConfirmed).toBe(true)
    })

    it.each([
      ['the same address', 'athlete@example.com', true],
      ['another address', 'other@example.com', false]
    ])('ends nothing when a session links %s', async (_name, email, expected) => {
      const row = userIs(false)
      h.event = eventWith({ 'next-auth.session-token': 'current' })
      h.prisma.session.findUnique.mockResolvedValue({
        expires: new Date(Date.now() + 60_000),
        user: active
      })
      h.adapter.getSessionAndUser.mockResolvedValue({
        session: { sessionToken: 'current', expires: new Date() },
        user: { id: 'user-1' }
      })

      expect((await signIn('google', { ...google, email, session: 'current' })).redirect).toBe(
        '/dashboard'
      )

      for (const reset of resets()) expect(reset).not.toHaveBeenCalled()
      expect(row.emailOwnershipConfirmed).toBe(expected)
    })

    describe('a method that must be connected again', () => {
      beforeEach(() => {
        h.prisma.account.findUnique.mockResolvedValue({
          confirmationRequiredAt: new Date(),
          user: active
        })
        h.adapter.getUserByAccount.mockResolvedValue({ id: 'user-1' })
      })
      const session = (id: string) => {
        h.event = eventWith({ 'next-auth.session-token': 'current' })
        h.prisma.session.findUnique.mockResolvedValue({
          expires: new Date(Date.now() + 60_000),
          user: { id, deactivatedAt: null }
        })
        h.adapter.getSessionAndUser.mockResolvedValue({ session: {}, user: { id } })
      }

      it('does not sign in on its own or for another user', async () => {
        expect((await signIn('intervals')).redirect).toContain('OAuthAccountNotLinked')
        session('user-2')
        expect((await signIn('intervals', { session: 'current' })).redirect).toContain(
          'OAuthAccountNotLinked'
        )
        expect(h.prisma.account.update).not.toHaveBeenCalled()
        expect(h.adapter.createSession).not.toHaveBeenCalled()
      })

      it('works again after the signed-in user connects it', async () => {
        session('user-1')
        expect((await signIn('intervals', { session: 'current' })).redirect).toBe('/dashboard')
        expect(h.prisma.account.update).toHaveBeenCalledWith(
          expect.objectContaining({ data: { confirmationRequiredAt: null } })
        )
      })
    })
  })
})
