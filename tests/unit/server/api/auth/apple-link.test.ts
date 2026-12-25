import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { createSign, generateKeyPairSync } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { createApp, createRouter, toWebHandler } from 'h3'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The installed (patched) next-auth and the handler of nuxt-auth run here with our real options,
// against a local stand-in for Apple's token endpoint.
const h = vi.hoisted(() => {
  process.env.NUXT_AUTH_SECRET = 'test-secret'
  process.env.APPLE_ID = 'com.example.web'
  process.env.APPLE_CLIENT_SECRET = 'client-secret'
  return {
    issuer: '',
    rows: { users: [], accounts: [], sessions: [], tokens: [] } as Record<string, any[]>
  }
})

const matches = (row: any, where: any = {}): boolean =>
  Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === 'OR') return value.some((item: any) => matches(row, item))
    if (typeof value === 'string') return row[key] === value
    if (value?.startsWith) return row[key].startsWith(value.startsWith)
    if (value?.gt) return row[key] > value.gt
    if (value?.lt) return row[key] < value.lt
    if (key === 'user') return matches(userOf(row), value)
    return row[key] === value
  })
const userOf = (row: any) => h.rows.users!.find((user) => user.id === row?.userId)
const table = (name: string) => ({
  findUnique: async ({ where }: any) => {
    const row = h.rows[name]!.find((item) =>
      matches(item, where.provider_providerAccountId ?? where)
    )
    return row ? { ...row, user: userOf(row) } : null
  },
  findMany: async ({ where }: any) => h.rows[name]!.filter((row) => matches(row, where)),
  count: async ({ where }: any) => h.rows[name]!.filter((row) => matches(row, where)).length,
  create: vi.fn(async ({ data }: any) => {
    h.rows[name]!.push(data)
    return data
  }),
  update: async ({ where, data }: any) => {
    const row = h.rows[name]!.find((item) => matches(item, where))
    return Object.assign(row, data)
  },
  updateMany: async ({ where, data }: any) => {
    const found = h.rows[name]!.filter((row) => matches(row, where))
    for (const row of found) Object.assign(row, data)
    return { count: found.length }
  },
  deleteMany: async ({ where }: any) => {
    const kept = h.rows[name]!.filter((row) => !matches(row, where))
    const count = h.rows[name]!.length - kept.length
    h.rows[name] = kept
    return { count }
  }
})

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    user: table('users'),
    account: table('accounts'),
    session: table('sessions'),
    verificationToken: table('tokens'),
    integration: { findUnique: async () => null }
  }
  prisma.$transaction = (run: any) => run(prisma)
  prisma.$queryRaw = async () => []
  return { prisma }
})
vi.mock('@next-auth/prisma-adapter', () => ({
  PrismaAdapter: (prisma: any) => ({
    createUser: (data: any) =>
      prisma.user.create({ data: { ...data, id: `user-${h.rows.users!.length + 1}` } }),
    getUserByAccount: async (key: any) =>
      (await prisma.account.findUnique({ where: { provider_providerAccountId: key } }))?.user ??
      null,
    getUserByEmail: (email: string) => prisma.user.findUnique({ where: { email } }),
    linkAccount: (data: any) => prisma.account.create({ data }),
    getSessionAndUser: async (sessionToken: string) => {
      const session = await prisma.session.findUnique({ where: { sessionToken } })
      return session && { session, user: session.user }
    },
    createSession: (data: any) => prisma.session.create({ data }),
    deleteSession: () => null
  })
}))
vi.mock('#auth', () => ({
  // What nuxt-auth does around next-auth.
  NuxtAuthHandler: (options: any) => {
    const { AuthHandler } = createRequire(import.meta.url)('next-auth/core')
    return async (event: any) => {
      const { getHeaders, getQuery, isMethod, parseCookies, readBody, sendRedirect, setCookie } =
        await import('h3')
      const [action, providerId] = event.context.params._.split('/')
      const body = isMethod(event, 'POST') ? await readBody(event) : undefined
      const result = await AuthHandler({
        req: {
          host: 'https://coachwatts.com/api/auth',
          body,
          cookies: parseCookies(event),
          query: getQuery(event),
          headers: getHeaders(event),
          method: event.method,
          action,
          providerId
        },
        options: { ...options, trustHost: true }
      })
      for (const { name, value, options: cookie } of result.cookies ?? []) {
        setCookie(event, name, value, cookie)
      }
      if (!result.redirect) return result.body
      if (body?.json) return { url: result.redirect }
      return sendRedirect(event, result.redirect)
    }
  }
}))
vi.mock('next-auth/providers/apple', async () => {
  const apple = createRequire(import.meta.url)('next-auth/providers/apple').default
  const local = (options: any) => ({
    ...apple(options),
    wellKnown: `${h.issuer}/.well-known/openid-configuration`
  })
  return { default: { default: local } }
})
vi.mock('next-auth/providers/google', () => ({
  default: { default: (o: any) => ({ id: 'google', type: 'oauth', ...o }) }
}))
vi.mock('next-auth/providers/strava', () => ({
  default: { default: (o: any) => ({ id: 'strava', type: 'oauth', ...o }) }
}))
const current = vi.hoisted(() => ({ event: null as any, isLost: false }))
vi.mock('nitropack/runtime', () => ({
  useEvent: () => {
    if (current.isLost) throw new Error('no event')
    return current.event
  }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../../server/utils/product-analytics', () => ({ recordAccountCreated: vi.fn() }))
vi.mock('../../../../../server/utils/referrals', () => ({ attributeReferralFromEvent: vi.fn() }))
vi.mock('../../../../../server/utils/deferred-provider-ingest', () => ({}))

const LINK_COOKIE = 'coachwatts.link-apple'
const SESSION_COOKIE = '__Secure-next-auth.session-token'
const settings = (result?: string) => `/profile/settings${result ? `?login_link=${result}` : ''}`
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
let apple: Server
/** What Apple confirms at the next code exchange. */
let identity: Record<string, unknown>
let exchanges: URLSearchParams[]

function idToken() {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: h.issuer, aud: 'com.example.web', iat: now, exp: now + 60, ...identity }
  const input = `${encode({ alg: 'RS256', kid: 'k' })}.${encode(claims)}`
  return `${input}.${createSign('RSA-SHA256').update(input).sign(keys.privateKey, 'base64url')}`
}

/** A browser: keeps cookies, and leaves out the ones that a cross-site POST does not carry. */
class Browser {
  jar = new Map<string, { value: string; attributes: string }>()

  constructor(session?: string) {
    if (session) this.jar.set(SESSION_COOKIE, { value: session, attributes: 'samesite=lax' })
  }

  async post(path: string, body: Record<string, string>, { crossSite = false, headers = {} } = {}) {
    const { default: route } = await import('../../../../../server/api/auth/[...]')
    const app = createApp({ onRequest: (event) => void (current.event = event) })
    app.use(createRouter().use('/api/auth/**:_', route))
    const cookie = [...this.jar]
      .filter(([, { attributes }]) => {
        const scope = attributes.match(/path=([^;]+)/)?.[1] ?? '/'
        return path.startsWith(scope) && (!crossSite || attributes.includes('samesite=none'))
      })
      .map(([name, { value }]) => `${name}=${value}`)
      .join('; ')
    const response = await toWebHandler(app)(
      new Request(`http://localhost${path}`, {
        method: 'POST',
        body: new URLSearchParams(body),
        headers: { cookie, 'x-forwarded-proto': 'https', ...headers }
      })
    )
    for (const header of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = header.split(/;\s*/)
      const [name = '', value = ''] = pair.split(/=(.*)/s)
      const isOver = attributes.some((item) => item.toLowerCase() === 'max-age=0')
      if (isOver) this.jar.delete(name)
      else this.jar.set(name, { value, attributes: attributes.join(';').toLowerCase() })
    }
    return response
  }

  /** Presses the Apple button and returns the address the browser is sent to. */
  async start(body: Record<string, string> = { link: 'true' }, headers = {}) {
    // The token itself, and its hash with the secret, as next-auth stores it.
    const { createHash } = await import('node:crypto')
    const hash = createHash('sha256').update('csrftest-secret').digest('hex')
    this.jar.set('__Host-next-auth.csrf-token', { value: `csrf%7C${hash}`, attributes: '' })
    const response = await this.post(
      '/api/auth/signin/apple',
      { csrfToken: 'csrf', json: 'true', callbackUrl: 'https://coachwatts.com/dashboard', ...body },
      { headers }
    )
    return (await response.json()).url as string
  }

  /** Returns from Apple. */
  async finish(state: string | null, body: Record<string, string> = { code: 'code' }) {
    const response = await this.post(
      '/api/auth/callback/apple',
      { ...body, ...(state && { state }) },
      { crossSite: true }
    )
    return response.headers.get('location')
  }
}

const stateOf = (url: string) => new URL(url).searchParams.get('state')
const appleRows = () => h.rows.accounts!.filter((row) => row.provider === 'apple')
const addAppleTo = (userId: string, confirmationRequiredAt: Date | null = null) =>
  h.rows.accounts!.push({
    provider: 'apple',
    providerAccountId: 'apple-1',
    userId,
    confirmationRequiredAt
  })

beforeAll(async () => {
  apple = createServer((req, res) => {
    const json = (value: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(value))
    }
    if (req.url === '/keys') {
      return json({
        keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }]
      })
    }
    if (req.url !== '/token') {
      return json({
        issuer: h.issuer,
        authorization_endpoint: 'https://appleid.apple.com/auth/authorize',
        token_endpoint: `${h.issuer}/token`,
        jwks_uri: `${h.issuer}/keys`
      })
    }
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      exchanges.push(new URLSearchParams(body))
      json({
        access_token: 'a',
        refresh_token: 'r',
        token_type: 'Bearer',
        expires_in: 60,
        id_token: idToken()
      })
    })
  })
  await new Promise<void>((resolve) => apple.listen(0, '127.0.0.1', resolve))
  h.issuer = `http://127.0.0.1:${(apple.address() as AddressInfo).port}`
})
afterAll(() => void apple.close())

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  exchanges = []
  identity = { sub: 'apple-1', email: 'relay@example.com', email_verified: 'true' }
  const user = (id: string) => ({
    id,
    email: `${id}@example.com`,
    deactivatedAt: null,
    signInMethodsResetAt: null,
    emailOwnershipConfirmed: true
  })
  h.rows = {
    users: [user('user-1'), user('user-2')],
    accounts: [{ provider: 'google', providerAccountId: 'g1', userId: 'user-1' }],
    sessions: ['user-1', 'user-2'].map((userId) => ({
      sessionToken: `session-${userId}`,
      userId,
      expires: new Date(Date.now() + 3_600_000)
    })),
    tokens: []
  }
})
afterEach(() => {
  current.isLost = false
  vi.useRealTimers()
})

describe('linking Apple from the settings (CW-1177)', () => {
  /** Nothing was linked, created or signed in. */
  const expectUnchanged = (accounts = 1) => {
    expect(h.rows.accounts).toHaveLength(accounts)
    expect(h.rows.users).toHaveLength(2)
    expect(h.rows.sessions).toHaveLength(2)
  }

  it('adds the login to the signed-in user, whatever its email, and keeps the session', async () => {
    const browser = new Browser('session-user-1')
    const url = await browser.start()
    expect(new URL(url).origin).toBe('https://appleid.apple.com')
    expect(browser.jar.get(LINK_COOKIE)!.attributes).toBe(
      'max-age=600;path=/api/auth/callback/apple;httponly;secure;samesite=none'
    )

    expect(await browser.finish(stateOf(url))).toBe(settings('linked'))

    expect(appleRows()).toEqual([
      expect.objectContaining({
        userId: 'user-1',
        providerAccountId: 'apple-1',
        refresh_token: 'r'
      })
    ])
    expect(h.rows.users).toHaveLength(2)
    expect(h.rows.sessions).toHaveLength(2)
    expect(browser.jar.get(SESSION_COOKIE)!.value).toBe('session-user-1')
    expect(browser.jar.has(LINK_COOKIE)).toBe(false)
    expect(h.rows.tokens).toEqual([])
    expect(exchanges[0]!.get('code_verifier')).toBeTruthy()
  })

  it('stays with the signed-in user when another user has the address', async () => {
    identity.email = 'user-2@example.com'
    const browser = new Browser('session-user-1')
    expect(await browser.finish(stateOf(await browser.start()))).toBe(settings('linked'))
    expect(appleRows()[0].userId).toBe('user-1')
  })

  it('connects a login of the same user again', async () => {
    addAppleTo('user-1', new Date())
    const browser = new Browser('session-user-1')
    expect(await browser.finish(stateOf(await browser.start()))).toBe(settings('linked'))
    expect(appleRows()).toEqual([
      expect.objectContaining({ confirmationRequiredAt: null, refresh_token: 'r' })
    ])
  })

  it.each([null, new Date()])('refuses an Apple account of another user (%s)', async (required) => {
    addAppleTo('user-2', required)
    const browser = new Browser('session-user-1')
    expect(await browser.finish(stateOf(await browser.start()))).toBe(settings('in-use'))
    expect(appleRows()).toEqual([
      expect.objectContaining({ userId: 'user-2', confirmationRequiredAt: required })
    ])
    expectUnchanged(2)
  })

  it('refuses an Apple account that someone else just started to use', async () => {
    const { prisma } = await import('../../../../../server/utils/db')
    vi.mocked(prisma.account.create).mockRejectedValueOnce(
      Object.assign(new Error('unique'), { code: 'P2002' })
    )
    const browser = new Browser('session-user-1')
    expect(await browser.finish(stateOf(await browser.start()))).toBe(settings('in-use'))
    expectUnchanged()
  })

  describe('refuses a callback', () => {
    it('without its request context, and never signs in instead', async () => {
      addAppleTo('user-2')
      const browser = new Browser('session-user-1')
      const state = stateOf(await browser.start())
      current.isLost = true
      const location = await browser.finish(state)

      expect(exchanges).toHaveLength(1)
      expect(location).toBe(settings('failed'))
      expect(browser.jar.get(SESSION_COOKIE)!.value).toBe('session-user-1')
      expectUnchanged(2)
    })

    it('that is sent again', async () => {
      const browser = new Browser('session-user-1')
      const state = stateOf(await browser.start())
      const cookies = new Map(browser.jar)
      await browser.finish(state)
      h.rows.accounts!.pop()

      browser.jar = cookies
      expect(await browser.finish(state)).toBe(settings('failed'))
      expect(exchanges).toHaveLength(1)
      expectUnchanged()
    })

    it('in another browser, signed in or not', async () => {
      const state = stateOf(await new Browser('session-user-1').start())
      for (const other of [new Browser(), new Browser('session-user-2')]) {
        expect(await other.finish(state)).toBe(settings('failed'))
      }
      // This one is in the middle of its own link.
      const linking = new Browser('session-user-2')
      await linking.start()
      expect(await linking.finish(state)).toBe(settings('failed'))
      expect(exchanges).toEqual([])
      expectUnchanged()
    })

    it('after ten minutes', async () => {
      const browser = new Browser('session-user-1')
      const state = stateOf(await browser.start())
      vi.useFakeTimers({ now: Date.now() + 10 * 60_000 + 1, toFake: ['Date'] })
      expect(await browser.finish(state)).toBe(settings('failed'))
      expect(exchanges).toEqual([])
      expectUnchanged()
    })

    it.each([
      ['a changed user', (payload: any) => ({ ...payload, userId: 'user-2' })],
      ['a later expiry', (payload: any) => ({ ...payload, expires: payload.expires + 1 })]
    ])('with %s in the cookie', async (_name, change) => {
      const browser = new Browser('session-user-1')
      const state = stateOf(await browser.start())
      const cookie = browser.jar.get(LINK_COOKIE)!
      const [payload, signature] = cookie.value.split('.')
      const changed = change(JSON.parse(Buffer.from(payload!, 'base64url').toString()))
      cookie.value = `${Buffer.from(JSON.stringify(changed)).toString('base64url')}.${signature}`
      expect(await browser.finish(state)).toBe(settings('failed'))
      expectUnchanged()
    })

    it.each(['', 'x', 'x.y', 'e30.', '.e30', 'a.b.c'])('with the cookie "%s"', async (value) => {
      const browser = new Browser('session-user-1')
      const state = stateOf(await browser.start())
      browser.jar.get(LINK_COOKIE)!.value = value
      expect(await browser.finish(state)).toBe(settings('failed'))
      expectUnchanged()
    })

    it.each([
      ['signed out', () => h.rows.sessions!.shift()],
      ['expired', () => (h.rows.sessions![0].expires = new Date(0))],
      ['deactivated', () => (h.rows.users![0].deactivatedAt = new Date())]
    ])('when the session that started it is %s', async (_name, end) => {
      const browser = new Browser('session-user-1')
      const state = stateOf(await browser.start())
      end()
      expect(await browser.finish(state)).toBe(settings('failed'))
      expect(appleRows()).toEqual([])
      expect(h.rows.users).toHaveLength(2)
    })

    it('that Apple does not confirm', async () => {
      const browser = new Browser('session-user-1')
      identity.aud = 'someone-else'
      expect(await browser.finish(stateOf(await browser.start()))).toBe(settings('failed'))
      expectUnchanged()
    })
  })

  it('returns to the settings after a cancel, which ends the link', async () => {
    const browser = new Browser('session-user-1')
    const state = stateOf(await browser.start())
    expect(await browser.finish(state, { error: 'user_cancelled_authorize' })).toBe(settings())
    expect(h.rows.tokens).toEqual([])
    expectUnchanged()
  })

  it('keeps only the latest link of a user', async () => {
    const [first, second] = [new Browser('session-user-1'), new Browser('session-user-1')]
    const state = stateOf(await first.start())
    await second.start()
    expect(await first.finish(state)).toBe(settings('failed'))
    expect(h.rows.tokens).toHaveLength(1)
  })

  it('starts nothing without a valid session or CSRF token', async () => {
    expect(await new Browser().start()).toBe(settings('failed'))
    expect(await new Browser('unknown').start()).toBe(settings('failed'))
    const browser = new Browser('session-user-1')
    expect(await browser.start({ link: 'true', csrfToken: 'wrong' })).toContain('csrf=true')
    expect(browser.jar.has(LINK_COOKIE)).toBe(false)
    expect(h.rows.tokens).toEqual([])
  })

  describe('while acting as someone else', () => {
    it('refuses a coach acting as an athlete, for every provider', async () => {
      const browser = new Browser('session-user-1')
      browser.jar.set('coach_wattz_act_as_user', { value: 'user-2', attributes: '' })
      expect(await browser.start()).toBe(settings('acting-as'))
      const google = await browser.post('/api/auth/signin/google', { link: 'true' })
      expect(await google.json()).toEqual({ url: settings('acting-as') })
      expect(browser.jar.has('coachwatts.link-login')).toBe(false)
      expect(browser.jar.has(LINK_COOKIE)).toBe(false)

      browser.jar.delete('coach_wattz_act_as_user')
      expect(await browser.start({ link: 'true' }, { 'x-act-as-user': 'user-2' })).toBe(
        settings('acting-as')
      )
    })

    it('refuses an admin impersonating a user', async () => {
      const { createImpersonationCookie, IMPERSONATED_USER_COOKIE } =
        await import('../../../../../server/utils/impersonation')
      const event: any = {
        node: { req: { headers: { cookie: `${SESSION_COOKIE}=session-user-1` } } }
      }
      const browser = new Browser('session-user-1')
      browser.jar.set(IMPERSONATED_USER_COOKIE, {
        value: createImpersonationCookie(event, 'user-2')!,
        attributes: ''
      })
      expect(await browser.start()).toBe(settings('acting-as'))
    })

    it('allows it when the act-as cookie names the user themselves', async () => {
      const browser = new Browser('session-user-1')
      browser.jar.set('coach_wattz_act_as_user', { value: 'user-1', attributes: '' })
      expect(stateOf(await browser.start())).toBeTruthy()
    })
  })

  describe('a normal Apple sign-in', () => {
    const signIn = async (browser: Browser) => {
      const url = await browser.start({})
      expect(stateOf(url)).toBeNull()
      return browser.finish(null)
    }

    it('signs in with its own session, also with one open', async () => {
      addAppleTo('user-2')
      for (const browser of [new Browser(), new Browser('session-user-1')]) {
        expect(await signIn(browser)).toBe('https://coachwatts.com/dashboard')
        const token = browser.jar.get(SESSION_COOKIE)!.value
        expect(h.rows.sessions!.find((row) => row.sessionToken === token).userId).toBe('user-2')
      }
    })

    it('ignores a link that was started before and not finished', async () => {
      const browser = new Browser('session-user-1')
      await browser.start()
      const link = browser.jar.get(LINK_COOKIE)!
      await browser.start({})
      expect(browser.jar.has(LINK_COOKIE)).toBe(false)

      browser.jar.set(LINK_COOKIE, link)
      expect(await browser.finish(null)).toBe('https://coachwatts.com/dashboard')
      expect(appleRows()).toEqual([expect.objectContaining({ userId: 'user-3' })])
    })
  })
})
