import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createApp, createRouter, setCookie, toWebHandler } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  options: null as any,
  authHandler: vi.fn(),
  event: null as any,
  prisma: {
    account: { count: vi.fn() },
    session: { deleteMany: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn() },
    integration: { upsert: vi.fn() }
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
vi.mock('nitropack/runtime', () => ({ useEvent: () => h.event }))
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

const intentOf = (session: string) => createHash('sha256').update(session).digest('hex')
const eventWith = (cookies: Record<string, string>): any => ({
  context: {},
  node: {
    req: {
      headers: {
        cookie: Object.entries(cookies)
          .map(([key, value]) => `${key}=${value}`)
          .join('; ')
      }
    },
    res: { getHeader: vi.fn(), removeHeader: vi.fn(), setHeader: vi.fn(), appendHeader: vi.fn() }
  }
})

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  await import('../../../../server/api/auth/[...]')
})

// Runs the installed (patched) next-auth callback route with our real options.
describe('provider callback in a browser with a session (CW-1214)', () => {
  const require = createRequire(import.meta.url)
  const core = path.resolve(process.cwd(), 'node_modules/next-auth/core')

  beforeEach(() => {
    h.event = eventWith({ '__Secure-next-auth.session-token': 'current' })
    h.prisma.account.count.mockResolvedValue(2)
    h.prisma.user.findUnique.mockResolvedValue(null)
    h.adapter.getUserByAccount.mockResolvedValue(null)
    h.adapter.getUserByEmail.mockResolvedValue(null)
    h.adapter.getSessionAndUser.mockResolvedValue({
      session: { sessionToken: 'current', expires: new Date() },
      user: { id: 'open-session-user' }
    })
    h.adapter.createUser.mockImplementation(async (user: any) => ({ ...user, id: 'new-user' }))
    h.adapter.createSession.mockImplementation(async (session: any) => session)
  })

  async function signIn() {
    const oauthPath = require.resolve(path.join(core, 'lib/oauth/callback.js'))
    require(oauthPath)
    require.cache[oauthPath]!.exports = {
      __esModule: true,
      default: async () => ({
        profile: { id: '42', name: 'A', email: 'athlete@example.com' },
        account: { provider: 'google', type: 'oauth', providerAccountId: '42' },
        OAuthProfile: {},
        cookies: []
      })
    }
    return require(path.join(core, 'routes/callback.js')).default({
      method: 'GET',
      query: {},
      headers: {},
      cookies: {},
      sessionStore: { value: 'current' },
      options: {
        ...h.options,
        provider: { id: 'google', type: 'oauth', allowDangerousEmailAccountLinking: true },
        url: 'https://coachwatts.com/api/auth',
        callbackUrl: '/dashboard',
        jwt: {},
        session: { strategy: 'database', maxAge: 60, generateSessionToken: () => 'new-session' },
        cookies: { sessionToken: { name: 'session', options: {} } },
        logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn() }
      }
    })
  }
  const expectOwnSession = (userId: string) => {
    expect(h.adapter.createSession).toHaveBeenCalledWith(expect.objectContaining({ userId }))
    expect(h.prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { sessionToken: 'current' }
    })
  }

  it('creates an own account for a new login', async () => {
    expect((await signIn()).redirect).toBe('/dashboard')
    expect(h.adapter.linkAccount).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'new-user' })
    )
    expectOwnSession('new-user')
  })

  it("switches to the login's own account", async () => {
    h.adapter.getUserByAccount.mockResolvedValue({ id: 'user-1' })
    expect((await signIn()).redirect).toBe('/dashboard')
    expectOwnSession('user-1')
  })

  it('links a login that was added from the open session', async () => {
    h.event = eventWith({
      '__Secure-next-auth.session-token': 'current',
      'coachwatts.link-login': intentOf('current')
    })
    expect((await signIn()).redirect).toBe('/dashboard')
    expect(h.adapter.linkAccount).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'open-session-user' })
    )
    expect(h.prisma.session.deleteMany).not.toHaveBeenCalled()
  })

  it('does not link when the intent belongs to an earlier session', async () => {
    h.event = eventWith({
      '__Secure-next-auth.session-token': 'current',
      'coachwatts.link-login': intentOf('earlier')
    })
    await signIn()
    expectOwnSession('new-user')
  })
})

describe('auth route (CW-1214)', () => {
  const request = async (url: string, init: RequestInit = {}) => {
    const { default: route } = await import('../../../../server/api/auth/[...]')
    const app = createApp().use(createRouter().use('/api/auth/**:_', route))
    const headers = { 'x-forwarded-proto': 'https', ...init.headers }
    const response = await toWebHandler(app)(
      new Request(`http://localhost${url}`, { ...init, headers })
    )
    return response.headers.getSetCookie()
  }
  const start = (body: string, cookie: string) =>
    request('/api/auth/signin/google', {
      method: 'POST',
      body,
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }
    })
  const session = '__Secure-next-auth.session-token=current'
  const forgotten = expect.stringMatching(/^coachwatts\.link-login=; Max-Age=0/)

  beforeEach(() => {
    h.authHandler.mockImplementation((event: any) => {
      setCookie(event, 'next-auth.callback-url', 'https://coachwatts.com/dashboard')
      setCookie(event, '__Secure-next-auth.session-token', 'renewed')
      return {}
    })
  })

  it('remembers the session a login is added to', async () => {
    const cookies = await start('link=true', session)
    expect(cookies).toContainEqual(
      expect.stringContaining(`coachwatts.link-login=${intentOf('current')};`)
    )
    expect(cookies).toContainEqual(expect.stringContaining('next-auth.callback-url='))
  })

  it('forgets it for any other sign-in, and after the callback', async () => {
    expect(await start('csrfToken=x', session)).toContainEqual(forgotten)
    expect(await start('link=true', 'a=b')).toContainEqual(forgotten)
    expect(await request('/api/auth/callback/google?code=1')).toContainEqual(forgotten)
  })

  it('changes neither the way back nor the session when a page asks for its session', async () => {
    const headers = { cookie: 'coachwatts.session-sent=1' }
    expect(await request('/api/auth/session?callbackUrl=/dashboard', { headers })).toEqual([])
  })

  it('extends the session cookie once a day', async () => {
    expect(await request('/api/auth/session')).toEqual([
      expect.stringContaining('session-token=renewed'),
      expect.stringMatching(/^coachwatts\.session-sent=1; Max-Age=86400/)
    ])
  })

  it('sends the way back along with the form post of Apple', () => {
    expect(h.options.cookies.callbackUrl).toEqual({
      name: 'next-auth.callback-url',
      options: expect.objectContaining({ sameSite: 'none', secure: true, httpOnly: true })
    })
  })
})
