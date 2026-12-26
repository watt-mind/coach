import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createApp, createRouter, setCookie, toWebHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordAccountCreated } from '../../../../server/utils/product-analytics'
import {
  accountNotLinkedPath,
  decideUnlinkedSignIn,
  provesAccountOwnership
} from '../../../../server/utils/auth-account-linking'
import {
  triggerInitialProviderIngest,
  userHasHealthConsent
} from '../../../../server/utils/deferred-provider-ingest'

const h = vi.hoisted(() => ({
  options: null as any,
  authHandler: vi.fn(),
  notify: vi.fn(),
  event: null as any,
  prisma: {
    account: {
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn()
    },
    session: { findUnique: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    oAuthAuthCode: { deleteMany: vi.fn() },
    oAuthToken: { deleteMany: vi.fn() },
    apiKey: { deleteMany: vi.fn() },
    shareToken: { deleteMany: vi.fn() },
    mobilePushDevice: { deleteMany: vi.fn() },
    coachingInvite: { updateMany: vi.fn() },
    coachingRequest: { updateMany: vi.fn() },
    coachingRelationship: { deleteMany: vi.fn() },
    teamMember: { deleteMany: vi.fn() },
    athleteGroupMember: { deleteMany: vi.fn() },
    $queryRaw: vi.fn(),
    verificationToken: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
    integration: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() }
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
    return h.authHandler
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
vi.mock('../../../../server/utils/notifications', () => ({ createUserNotification: h.notify }))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'athlete@example.com' } }))
}))
vi.mock('../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../server/utils/product-analytics', () => ({ recordAccountCreated: vi.fn() }))
vi.mock('../../../../server/utils/referrals', () => ({ attributeReferralFromEvent: vi.fn() }))
vi.mock('../../../../server/utils/deferred-provider-ingest', () => ({
  triggerInitialProviderIngest: vi.fn(),
  userHasHealthConsent: vi.fn().mockResolvedValue(false)
}))

const active = { id: 'user-1', deactivatedAt: null, signInMethodsResetAt: null }
const deactivated = { ...active, deactivatedAt: new Date() }
const reset = { ...active, signInMethodsResetAt: new Date() }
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
    },
    res: { getHeader: vi.fn(), removeHeader: vi.fn(), setHeader: vi.fn(), appendHeader: vi.fn() }
  }
})
/** Cookies of a sign-in started with "Link" in the settings. */
const linkingFrom = (session: string) => ({
  '__Secure-next-auth.session-token': session,
  'coachwatts.link-login': createHash('sha256').update(session).digest('hex')
})

describe('decideUnlinkedSignIn', () => {
  it.each([
    ['intervals, email in use', {}, 'refuse'],
    ['strava, email in use', { provider: 'strava' }, 'refuse'],
    ['a verified claim from strava', { provider: 'strava', emailVerified: true }, 'refuse'],
    ['matching integration', { integrationUserId: 'user-1' }, 'allow'],
    [
      'matching integration after a reset',
      { integrationUserId: 'user-1', emailUser: reset },
      'refuse'
    ],
    [
      'google verified after a reset',
      { provider: 'google', emailVerified: true, emailUser: reset },
      'allow'
    ],
    ['signed in after a reset', { sessionUser: reset, emailUser: reset }, 'allow-with-session'],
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
      'next-auth.callback-url': `https://coachwatts.com${target}`
    })
    expect(accountNotLinkedPath(event)).toBe(
      `/oauth${plain}&callbackUrl=${encodeURIComponent(target)}`
    )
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
    h.prisma.account.create.mockImplementation(async ({ data }: any) => data)
    h.prisma.account.update.mockImplementation(async ({ data }: any) => data)
    // The open sessions of a user, seen through the lookup by token that each test sets up.
    h.prisma.session.findMany.mockImplementation(async ({ where }: any) => {
      const row = await h.prisma.session.findUnique({ where: { sessionToken: 'current' } })
      const isOpen = row && row.expires > new Date() && (row.user.id ?? 'user-1') === where.userId
      return isOpen ? [{ sessionToken: 'current' }] : []
    })
    h.prisma.user.updateMany.mockResolvedValue({ count: 0 })
    for (const ended of [
      h.prisma.account.updateMany,
      h.prisma.session.deleteMany,
      h.prisma.oAuthToken.deleteMany,
      h.prisma.apiKey.deleteMany,
      h.prisma.integration.deleteMany,
      h.prisma.coachingInvite.updateMany,
      h.prisma.coachingRequest.updateMany,
      h.prisma.shareToken.deleteMany,
      h.prisma.coachingRelationship.deleteMany,
      h.prisma.teamMember.deleteMany
    ]) {
      ended.mockResolvedValue({ count: 0 })
    }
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

  it('tells the settings page when the Intervals.icu account is connected to another user', async () => {
    h.prisma.integration.upsert.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['provider', 'externalUserId'] }
      })
    )
    h.prisma.account.count.mockResolvedValue(2)
    const headers: Record<string, any> = {}
    h.event = {
      context: {},
      node: {
        req: { headers: {} },
        res: {
          getHeader: (name: string) => headers[name],
          setHeader: (name: string, value: any) => (headers[name] = value),
          removeHeader: () => {},
          appendHeader: (name: string, value: any) =>
            (headers[name] = [...[headers[name] ?? []].flat(), value])
        }
      }
    }

    await h.options.events.signIn({
      user: { id: 'user-1' },
      account: { provider: 'intervals', providerAccountId: 'i42', access_token: 't' }
    })

    expect(String(headers['set-cookie'])).toContain(
      'intervals_connect_error=account-already-linked'
    )
  })

  it.each([
    ['cw_cookie_consent=all', true],
    ['cw_cookie_consent=essential', false],
    ['', false]
  ])('tells Google about a new account only with consent (%s)', async (cookie, allowed) => {
    h.prisma.account.count.mockResolvedValue(1)
    h.event = { node: { req: { headers: { cookie } } } }
    await h.options.events.linkAccount({
      user: { id: 'user-1' },
      account: { provider: 'google' }
    })
    expect(recordAccountCreated).toHaveBeenCalledWith('user-1', 'google', {
      statisticsAllowed: allowed
    })
  })

  it.each(['intervals', 'strava'])('starts one import when %s is linked', async (provider) => {
    vi.mocked(userHasHealthConsent).mockResolvedValue(true)
    h.prisma.account.count.mockResolvedValue(2)

    expect((await signIn(provider)).redirect).toBe('/dashboard')

    expect(h.adapter.linkAccount).toHaveBeenCalledTimes(1)
    expect(h.prisma.integration.upsert).toHaveBeenCalledTimes(1)
    // Nothing is imported yet: a retry reads the missing date as a first import (CW-1347).
    const { create, update } = h.prisma.integration.upsert.mock.calls[0]![0]
    expect({ ...create, ...update }).not.toHaveProperty('lastSyncAt')
    expect(triggerInitialProviderIngest).toHaveBeenCalledTimes(1)
    expect(triggerInitialProviderIngest).toHaveBeenCalledWith(expect.any(String), provider)
    vi.mocked(userHasHealthConsent).mockResolvedValue(false)
  })

  it('logs no email when a provider profile is mapped or linked', async () => {
    const providers = h.options.providers.filter((provider: any) => provider.profile)
    for (const provider of providers) {
      await provider.profile({ id: 42, sub: '42', email: 'athlete@example.com' })
    }
    await h.options.events.linkAccount({
      user: { id: 'user-1', email: 'athlete@example.com' },
      account: { provider: 'google', providerAccountId: 'g1' }
    })

    expect(providers.length).toBeGreaterThan(1)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('to user user-1'))
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('athlete@example.com')
  })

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

  it('gets no session when its login is suspended after the check (CW-1257)', async () => {
    h.event = eventWith()
    h.adapter.getUserByAccount.mockResolvedValue(active)
    h.prisma.account.findUnique
      .mockResolvedValueOnce({ confirmationRequiredAt: null, user: active })
      .mockResolvedValueOnce({ confirmationRequiredAt: new Date() })

    expect((await signIn('strava')).redirect).toContain('OAuthAccountNotLinked')

    expect(h.prisma.session.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { sessionToken: 'new-session' }
    })
  })

  it('creates an account for an unknown email', async () => {
    expect((await signIn('strava')).redirect).toBe('/dashboard')
    expect(h.adapter.createUser).toHaveBeenCalled()
  })

  it('starts a trial for a new user, not for one a login is linked to by email', async () => {
    const trial = expect.objectContaining({ data: { trialEndsAt: expect.any(Date) } })
    emailInUse()
    await signIn('google', { raw: { email_verified: true } })
    expect(h.prisma.user.update).not.toHaveBeenCalledWith(trial)

    h.event = eventWith()
    h.prisma.user.findUnique.mockResolvedValue(null)
    h.adapter.getUserByEmail.mockResolvedValue(null)
    await signIn('google', { raw: { email_verified: true } })
    expect(h.prisma.user.update).toHaveBeenCalledWith(trial)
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
      h.event = eventWith(linkingFrom('current'))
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
      expect(h.prisma.account.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'user-1' })
      })
      expect(h.prisma.$queryRaw.mock.calls[0]![0].join('?')).toMatch(/"User".*FOR UPDATE/)
      expect(h.prisma.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(
        h.prisma.session.findMany.mock.invocationCallOrder[0]!
      )
    })

    it.each(['intervals', 'google'])(
      'links nothing for %s when the session ends in the meantime',
      async (provider) => {
        session(60_000)
        h.adapter.getSessionAndUser.mockResolvedValue({
          session: { sessionToken: 'current', expires: new Date() },
          user: { id: 'user-1' }
        })
        h.prisma.session.findMany.mockResolvedValue([])
        const raw = { email_verified: true }
        expect((await signIn(provider, { raw, session: 'current' })).redirect).toContain(
          'error=OAuthAccountNotLinked'
        )
        expect(h.prisma.account.create).not.toHaveBeenCalled()
        expect(h.adapter.linkAccount).not.toHaveBeenCalled()
        expect(h.adapter.createSession).not.toHaveBeenCalled()
      }
    )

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

  describe('not started from the open session (CW-1214)', () => {
    const authorize = '/api/oauth/authorize?response_type=code&client_id=app&state=s'
    beforeEach(() => {
      h.prisma.session.findUnique.mockResolvedValue({
        expires: new Date(Date.now() + 60_000),
        user: { id: 'other-user', deactivatedAt: null }
      })
      h.adapter.getSessionAndUser.mockResolvedValue({
        session: { sessionToken: 'current', expires: new Date() },
        user: { id: 'other-user' }
      })
      h.event = eventWith({
        '__Secure-next-auth.session-token': 'current',
        'next-auth.callback-url': `https://coachwatts.com${authorize}`
      })
    })
    const expectOwnSession = (userId: string) => {
      expect(h.adapter.createSession).toHaveBeenCalledWith(expect.objectContaining({ userId }))
      expect(h.prisma.session.deleteMany).toHaveBeenCalledWith({
        where: { sessionToken: 'current' }
      })
    }

    it('creates an own account for a new login', async () => {
      await signIn('google', { session: 'current', raw: { email_verified: true } })
      expect(h.adapter.linkAccount).not.toHaveBeenCalled()
      expect(h.prisma.account.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'new-user' })
      })
      expectOwnSession('new-user')
    })

    it('finds the account with the same confirmed email', async () => {
      emailInUse()
      await signIn('google', { session: 'current', raw: { email_verified: true } })
      expect(h.prisma.account.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'user-1' })
      })
      expectOwnSession('user-1')
    })

    it('refuses an email that is in use and not confirmed', async () => {
      emailInUse()
      const { redirect } = await signIn('intervals', { session: 'current' })
      expect(redirect).toBe(
        `/oauth/login?error=OAuthAccountNotLinked&callbackUrl=${encodeURIComponent(authorize)}`
      )
      expect(h.adapter.createSession).not.toHaveBeenCalled()
    })

    it("switches to the login's own account", async () => {
      h.prisma.account.findUnique.mockResolvedValue({
        user: { id: 'user-1', deactivatedAt: null }
      })
      h.adapter.getUserByAccount.mockResolvedValue({ id: 'user-1' })
      expect((await signIn('google', { session: 'current' })).redirect).toBe('/dashboard')
      expectOwnSession('user-1')
    })
  })

  it('does not reconnect a suspended method for a sign-in without the intent to link', async () => {
    h.prisma.account.findUnique.mockResolvedValue({
      confirmationRequiredAt: new Date(),
      user: active
    })
    h.prisma.session.findUnique.mockResolvedValue({
      expires: new Date(Date.now() + 60_000),
      user: { id: 'user-1', deactivatedAt: null }
    })
    // Started from an earlier session of this browser.
    h.event = eventWith({
      ...linkingFrom('earlier'),
      '__Secure-next-auth.session-token': 'current'
    })
    expect((await signIn('google', { session: 'current' })).redirect).toContain(
      'OAuthAccountNotLinked'
    )
    expect(h.prisma.account.update).not.toHaveBeenCalled()
  })

  describe('auth route (CW-1214)', () => {
    const request = async (path: string, init: RequestInit = {}) => {
      const { default: route } = await import('../../../../server/api/auth/[...]')
      const app = createApp().use(createRouter().use('/api/auth/**:_', route))
      const headers = { 'x-forwarded-proto': 'https', ...init.headers }
      const response = await toWebHandler(app)(
        new Request(`http://localhost${path}`, { ...init, headers })
      )
      return response.headers.getSetCookie()
    }
    const start = (body: string, cookie: string) =>
      request('/api/auth/signin/google', {
        method: 'POST',
        body,
        headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }
      })
    const intent = linkingFrom('current')['coachwatts.link-login']

    beforeEach(() => {
      h.authHandler.mockImplementation((event: any) => {
        setCookie(event, 'next-auth.callback-url', 'https://coachwatts.com/dashboard')
        setCookie(event, '__Secure-next-auth.session-token', 'renewed')
        return {}
      })
    })

    it('remembers the session a login is added to', async () => {
      const cookies = await start('link=true', '__Secure-next-auth.session-token=current')
      expect(cookies).toContainEqual(expect.stringContaining(`coachwatts.link-login=${intent};`))
      expect(cookies).toContainEqual(expect.stringContaining('next-auth.callback-url='))
    })

    it.each([
      ['without asking to link', 'csrfToken=x', '__Secure-next-auth.session-token=current'],
      ['without a session', 'link=true', 'a=b']
    ])('forgets it for a sign-in %s', async (_name, body, cookie) => {
      expect(await start(body, cookie)).toContainEqual(
        expect.stringMatching(/^coachwatts\.link-login=; Max-Age=0/)
      )
    })

    it('uses it once', async () => {
      expect(await request('/api/auth/callback/google?code=1')).toContainEqual(
        expect.stringMatching(/^coachwatts\.link-login=; Max-Age=0/)
      )
    })

    it.each(['session', 'csrf', 'providers'])(
      'keeps the way back when a page asks for its %s',
      async (action) => {
        const cookies = await request(`/api/auth/${action}?callbackUrl=/dashboard`, {
          headers: { cookie: 'coachwatts.session-sent=1' }
        })
        expect(cookies).toEqual([])
      }
    )

    it('extends the session cookie once a day', async () => {
      const cookies = await request('/api/auth/session')
      expect(cookies).toEqual([
        expect.stringContaining('session-token=renewed'),
        expect.stringMatching(/^coachwatts\.session-sent=1; Max-Age=86400/)
      ])
    })

    it('never clears the session cookie for a page that asks for its session', async () => {
      h.authHandler.mockImplementation((event: any) => {
        setCookie(event, 'next-auth.session-token', '', { maxAge: 0 })
        return {}
      })
      expect(await request('/api/auth/session')).toEqual([])
    })
  })

  it('sends the way back along with the form post of Apple', () => {
    expect(h.options.cookies.callbackUrl).toEqual({
      name: 'next-auth.callback-url',
      options: expect.objectContaining({ sameSite: 'none', secure: true, httpOnly: true })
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
    const accessOfOthers = () => [
      h.prisma.shareToken.deleteMany,
      h.prisma.coachingInvite.updateMany,
      h.prisma.coachingRequest.updateMany,
      h.prisma.coachingRelationship.deleteMany,
      h.prisma.teamMember.deleteMany,
      h.prisma.athleteGroupMember.deleteMany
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
      expect(h.prisma.verificationToken.deleteMany).toHaveBeenCalledWith({
        where: {
          identifier: { in: ['app-web-handoff:user-1', 'app-web-handoff-pending:user-1'] }
        }
      })
      // The new method is added after the earlier ones were marked, and gets a new session.
      expect(h.prisma.account.create.mock.invocationCallOrder[0]!).toBeGreaterThan(
        h.prisma.account.updateMany.mock.invocationCallOrder[0]!
      )
      expect(h.adapter.createSession.mock.invocationCallOrder[0]!).toBeGreaterThan(
        h.prisma.session.deleteMany.mock.invocationCallOrder[0]!
      )
      expect(row.emailOwnershipConfirmed).toBe(true)
      expect(h.prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { signInMethodsResetAt: expect.any(Date) }
      })
    })

    it.each([
      ['sessions', [1, 0, 0], ['other browsers'], ['mobile app', 'API keys']],
      ['app tokens', [0, 2, 0], ['mobile app'], ['other browsers', 'API keys']],
      ['everything', [1, 1, 1], ['other browsers', 'mobile app', 'API keys'], []]
    ])('names what to renew after ending %s', async (_name, counts, named, unnamed) => {
      userIs(false)
      emailInUse()
      h.prisma.session.deleteMany.mockResolvedValue({ count: counts[0] })
      h.prisma.oAuthToken.deleteMany.mockResolvedValue({ count: counts[1] })
      h.prisma.apiKey.deleteMany.mockResolvedValue({ count: counts[2] })

      await signIn('google', google)

      expect(h.notify).toHaveBeenCalledExactlyOnceWith(
        'user-1',
        expect.objectContaining({ link: '/profile/settings' })
      )
      const { message } = h.notify.mock.calls[0]![1]
      for (const text of named) expect(message).toContain(text)
      for (const text of unnamed) expect(message).not.toContain(text)
    })

    it('sends no notification when nothing ended, and signs in when it fails', async () => {
      userIs(false)
      emailInUse()
      h.prisma.account.updateMany.mockResolvedValue({ count: 1 })
      await signIn('google', google)
      expect(h.notify).not.toHaveBeenCalled()

      userIs(false)
      h.prisma.apiKey.deleteMany.mockResolvedValue({ count: 1 })
      h.notify.mockRejectedValueOnce(new Error('offline'))
      expect((await signIn('google', google)).redirect).toBe('/dashboard')
      expect(h.notify).toHaveBeenCalledTimes(1)
    })

    it('ends the Telegram link and pending invitations, and names them (CW-1163)', async () => {
      userIs(false)
      emailInUse()
      h.prisma.integration.deleteMany.mockResolvedValue({ count: 1 })
      h.prisma.coachingInvite.updateMany.mockResolvedValue({ count: 1 })

      await signIn('google', google)

      expect(h.prisma.integration.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', provider: 'telegram' }
      })
      expect(h.prisma.shareToken.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          OR: [{ resourceType: 'TELEGRAM_LINK' }, { expiresAt: { lte: expect.any(Date) } }]
        }
      })
      expect(h.prisma.mobilePushDevice.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' }
      })
      for (const pending of [h.prisma.coachingInvite, h.prisma.coachingRequest]) {
        expect(pending.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ athleteId: 'user-1', status: 'PENDING' })
          })
        )
      }
      const { message } = h.notify.mock.calls[0]![1]
      expect(message).toContain('connect Telegram again')
      expect(message).toContain('coaching invite')
      expect(message).not.toContain('invite your coach again')
    })

    it('ends the access of coaches, teams and share links, and names them (CW-1170)', async () => {
      userIs(false)
      emailInUse()
      const { shareToken, coachingRelationship, teamMember, athleteGroupMember } = h.prisma
      shareToken.deleteMany.mockResolvedValue({ count: 2 })
      coachingRelationship.deleteMany.mockResolvedValue({ count: 1 })
      teamMember.deleteMany.mockResolvedValue({ count: 1 })

      await signIn('google', google)

      expect(shareToken.deleteMany).toHaveBeenLastCalledWith({ where: { userId: 'user-1' } })
      // Only as an athlete: their own athletes and staff roles stay.
      expect(coachingRelationship.deleteMany).toHaveBeenCalledExactlyOnceWith({
        where: { athleteId: 'user-1' }
      })
      expect(teamMember.deleteMany).toHaveBeenCalledExactlyOnceWith({
        where: { userId: 'user-1', role: 'ATHLETE' }
      })
      expect(athleteGroupMember.deleteMany).toHaveBeenCalledExactlyOnceWith({
        where: { athleteId: 'user-1' }
      })
      const { message } = h.notify.mock.calls[0]![1]
      expect(message).toContain('invite your coach again')
      expect(message).toContain('join your team again')
      expect(message).toContain('create new share links')
    })

    it('removes coaches and teams after invitations being accepted have finished', async () => {
      userIs(false)
      emailInUse()
      await signIn('google', google)

      const order = (mock: any) => mock.mock.invocationCallOrder[0]!
      const locked = order(h.prisma.$queryRaw)
      expect(h.prisma.$queryRaw.mock.calls[0]![0].join('?')).toMatch(/"User".*FOR UPDATE/)
      for (const pending of [h.prisma.coachingInvite, h.prisma.coachingRequest]) {
        expect(order(pending.updateMany)).toBeLessThan(locked)
      }
      for (const access of [
        h.prisma.coachingRelationship,
        h.prisma.teamMember,
        h.prisma.athleteGroupMember
      ]) {
        expect(order(access.deleteMany)).toBeGreaterThan(locked)
      }
    })

    it.each([null, true])('ends nothing for an account with the state %s', async (state) => {
      const row = userIs(state)
      emailInUse()

      expect((await signIn('google', google)).redirect).toBe('/dashboard')

      expect(h.prisma.account.create).toHaveBeenCalledTimes(1)
      for (const reset of [
        ...resets(),
        ...accessOfOthers(),
        h.prisma.verificationToken.deleteMany
      ]) {
        expect(reset).not.toHaveBeenCalled()
      }
      expect(row.emailOwnershipConfirmed).toBe(true)
    })

    it.each([
      ['the same address', 'athlete@example.com', true],
      ['another address', 'other@example.com', false]
    ])('ends nothing when a session links %s', async (_name, email, expected) => {
      const row = userIs(false)
      h.event = eventWith(linkingFrom('current'))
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

      for (const reset of [
        ...resets(),
        ...accessOfOthers(),
        h.prisma.verificationToken.deleteMany
      ]) {
        expect(reset).not.toHaveBeenCalled()
      }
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
        h.event = eventWith(linkingFrom('current'))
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

      it('gets no new session when the old one ends in the meantime', async () => {
        session('user-1')
        h.adapter.getSessionAndUser.mockResolvedValue(null)
        expect((await signIn('intervals', { session: 'current' })).redirect).toContain(
          'OAuthAccountNotLinked'
        )
        expect(h.adapter.createSession).not.toHaveBeenCalled()

        h.prisma.account.update.mockClear()
        h.prisma.session.findMany.mockResolvedValue([])
        expect((await signIn('intervals', { session: 'current' })).redirect).toContain(
          'OAuthAccountNotLinked'
        )
        expect(h.prisma.account.update).not.toHaveBeenCalled()
      })
    })

    describe('from sign-up to connecting the first method again', () => {
      let rows: Record<'users' | 'accounts' | 'integrations' | 'sessions', any[]>
      const matches = (row: any, where: any) =>
        Object.entries(where).every(([key, value]) => row[key] === value)
      const userOf = (row: any) => rows.users.find((user) => user.id === row?.userId)
      const account = ({ provider_providerAccountId: key }: any) =>
        rows.accounts.find((row) => matches(row, key))
      const add = (table: keyof typeof rows, row: any) => {
        rows[table].push(row)
        return row
      }
      const removeFrom =
        (table: keyof typeof rows) =>
        async ({ where }: any) => {
          const kept = rows[table].filter((row) => !matches(row, where))
          const count = rows[table].length - kept.length
          rows[table] = kept
          return { count }
        }
      const updateIn =
        (table: keyof typeof rows) =>
        async ({ where, data }: any) => {
          const found = rows[table].filter((row) => matches(row, where))
          for (const row of found) Object.assign(row, data)
          return { count: found.length }
        }

      beforeEach(() => {
        rows = { users: [], accounts: [], integrations: [], sessions: [] }
        const { prisma, adapter } = h
        prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
          rows.users.find((row) => matches(row, where))
        )
        prisma.user.update.mockImplementation(updateIn('users'))
        prisma.user.updateMany.mockImplementation(updateIn('users'))
        prisma.account.findUnique.mockImplementation(async ({ where }: any) => {
          const row = account(where)
          return row ? { ...row, user: userOf(row) } : null
        })
        prisma.account.count.mockImplementation(
          async ({ where }: any) =>
            rows.accounts.filter(
              (row) => row.userId === where.userId && row.provider !== where.provider?.not
            ).length
        )
        prisma.account.create.mockImplementation(async ({ data }: any) => add('accounts', data))
        prisma.account.update.mockImplementation(async ({ where, data }: any) =>
          Object.assign(account(where), data)
        )
        prisma.account.updateMany.mockImplementation(updateIn('accounts'))
        prisma.account.deleteMany.mockImplementation(removeFrom('accounts'))
        prisma.session.findUnique.mockImplementation(async ({ where }: any) => {
          const row = rows.sessions.find((session) => matches(session, where))
          return row ? { ...row, user: userOf(row) } : null
        })
        prisma.session.findMany.mockImplementation(async ({ where }: any) =>
          rows.sessions.filter((row) => row.userId === where.userId)
        )
        prisma.session.deleteMany.mockImplementation(removeFrom('sessions'))
        prisma.integration.findUnique.mockImplementation(
          async ({ where }: any) =>
            rows.integrations.find((row) => matches(row, where.provider_externalUserId)) ?? null
        )
        prisma.integration.upsert.mockImplementation(async ({ where, update, create }: any) => {
          const row = rows.integrations.find((item) => matches(item, where.userId_provider))
          return row ? Object.assign(row, update) : add('integrations', create)
        })
        prisma.integration.deleteMany.mockImplementation(removeFrom('integrations'))
        adapter.createUser.mockImplementation(async (user: any) =>
          add('users', { ...active, ...user, id: `user-${rows.users.length + 1}` })
        )
        adapter.linkAccount.mockImplementation(async (row: any) => add('accounts', row))
        adapter.getUserByEmail.mockImplementation(async (email: string) =>
          rows.users.find((row) => row.email === email)
        )
        adapter.getUserByAccount.mockImplementation(async (key: any) =>
          userOf(rows.accounts.find((row) => matches(row, key)))
        )
        adapter.createSession.mockImplementation(async (session: any) =>
          add('sessions', { ...session, sessionToken: `s${rows.sessions.length + 1}` })
        )
        adapter.getSessionAndUser.mockImplementation(async (sessionToken: string) => {
          const session = rows.sessions.find((row) => row.sessionToken === sessionToken)
          return session ? { session, user: userOf(session) } : null
        })
        vi.stubGlobal('prisma', prisma)
        vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
      })
      afterEach(() => vi.unstubAllGlobals())

      /** A sign-in in a browser that holds the given session, or none. */
      const visit = async (provider: string, session?: string) => {
        h.event = eventWith(session ? linkingFrom(session) : {})
        const raw = provider === 'google' ? { email_verified: true } : {}
        const { redirect } = await signIn(provider, { raw, session })
        return redirect as string
      }
      const refused = '/login?error=OAuthAccountNotLinked'
      const disconnectIntervals = async () => {
        const { default: disconnect } =
          await import('../../../../server/api/integrations/intervals/disconnect.delete')
        await disconnect({} as any)
      }
      const signUpThenOwnerSignsIn = async (provider: string) => {
        expect(await visit(provider)).toBe('/dashboard')
        expect(await visit('google')).toBe('/dashboard')
        expect(rows.users).toHaveLength(1)
        expect(rows.sessions).toHaveLength(1)
        return rows.sessions[0].sessionToken as string
      }

      it.each(['intervals', 'strava'])('confirms %s again from settings', async (provider) => {
        const session = await signUpThenOwnerSignsIn(provider)
        expect(rows.integrations).toHaveLength(1) // data sync continues

        expect(await visit(provider)).toBe(refused)
        expect(await visit(provider, session)).toBe('/dashboard')
        expect(await visit(provider)).toBe('/dashboard')
        expect(rows.users).toHaveLength(1)
      })

      it('tries once more when the reset is chosen as a deadlock victim', async () => {
        expect(await visit('intervals')).toBe('/dashboard')
        h.prisma.$transaction.mockRejectedValueOnce(
          Object.assign(new Error('deadlock'), { code: 'P2034' })
        )
        expect(await visit('google')).toBe('/dashboard')
        expect(rows.accounts.map((row) => row.provider)).toEqual(['intervals', 'google'])
      })

      it('stays refused after a disconnect until it is connected from a session', async () => {
        const session = await signUpThenOwnerSignsIn('intervals')
        const [integration] = rows.integrations

        await disconnectIntervals()
        expect(rows.accounts.map((row) => row.provider)).toEqual(['google'])
        expect(await visit('intervals')).toBe(refused)

        // A connection for data alone does not sign in either.
        rows.integrations.push({ ...integration, scope: 'ACTIVITY:WRITE' })
        expect(await visit('intervals')).toBe(refused)

        expect(await visit('intervals', session)).toBe('/dashboard')
        expect(await visit('intervals')).toBe('/dashboard')
      })

      it('does not sign in with a provider that was only connected for data', async () => {
        await visit('strava')
        const { id: userId } = rows.users[0]
        rows.integrations.push({ userId, provider: 'intervals', externalUserId: '42', scope: 'A' })
        await visit('google')
        expect(await visit('intervals')).toBe(refused)
      })
    })
  })
})
