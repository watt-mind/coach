import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const globals: Record<string, any> = {
    defineEventHandler: (handler: unknown) => handler,
    defineRouteMeta: () => {},
    useRuntimeConfig: () => ({ public: { siteUrl: 'https://coachwatts.com' } }),
    createError: (error: any) => Object.assign(new Error(error.message), error),
    getQuery: (event: any) => event.query,
    getCookie: (event: any, name: string) => event.jar[name],
    setCookie: (event: any, name: string, value: string) => {
      event.jar[name] = value
    },
    deleteCookie: (event: any, name: string) => {
      Reflect.deleteProperty(event.jar, name)
    },
    sendRedirect: (_event: unknown, url: string) => url
  }
  const prisma = {
    user: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), upsert: vi.fn() }
  }
  globals.prisma = prisma
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
  return { globals, prisma, getServerSession: vi.fn(), fetch: vi.fn() }
})

vi.mock('#imports', () => h.globals)
vi.mock('h3', async (importOriginal) => ({ ...(await importOriginal<any>()), ...h.globals }))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: h.globals.useRuntimeConfig }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: h.prisma }))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: h.getServerSession }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async (event: unknown) => (await h.getServerSession(event)).user
}))

const root = '../../../../../server/api/integrations'
const authorizeRoutes = import.meta.glob(
  '../../../../../server/api/integrations/*/authorize.get.ts'
)
const callbackRoutes = import.meta.glob('../../../../../server/api/integrations/*/callback.get.ts')
const providers = Object.keys(callbackRoutes).map((file) => file.split('/').at(-2)!)

const signInAs = (id: string) =>
  h.getServerSession.mockResolvedValue({ user: { id, email: `${id}@example.com` } })

const start = async (provider: string, jar: Record<string, string>) => {
  const route = (await authorizeRoutes[`${root}/${provider}/authorize.get.ts`]!()) as any
  return new URL(await route.default({ jar, context: {} })).searchParams.get('state')
}
const finish = async (provider: string, jar: Record<string, string>, state: string | null) => {
  const route = (await callbackRoutes[`${root}/${provider}/callback.get.ts`]!()) as any
  return route.default({ jar, query: { code: 'code', state } })
}

describe('a provider connects only the account that started it (CW-1157)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', h.fetch)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const provider of providers) {
      vi.stubEnv(`${provider.toUpperCase()}_CLIENT_ID`, 'client')
      vi.stubEnv(`${provider.toUpperCase()}_CLIENT_SECRET`, 'secret')
    }
    // Reaching the token exchange is enough here: it only happens after the check.
    h.fetch.mockImplementation(async () => new Response('{}', { status: 400 }))
  })

  it('covers every provider that can be connected', () => {
    expect(providers).toHaveLength(10)
    expect(Object.keys(authorizeRoutes)).toHaveLength(providers.length)
  })

  it.each(providers)('%s continues for the same account, once', async (provider) => {
    const jar = {}
    signInAs('user-a')
    const state = await start(provider, jar)

    await finish(provider, jar, state)
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(jar).toEqual({})

    await finish(provider, jar, state)
    expect(h.fetch).toHaveBeenCalledTimes(1)
  })

  it.each(providers)('%s stores nothing after switching accounts', async (provider) => {
    const jar = {}
    signInAs('user-a')
    const state = await start(provider, jar)
    signInAs('user-b')

    expect(await finish(provider, jar, state)).toMatch(/_error=(invalid_state|state-mismatch)$/)
    expect(jar).toEqual({})
    expect(h.fetch).not.toHaveBeenCalled()
    for (const write of ['create', 'update', 'upsert'] as const) {
      expect(h.prisma.integration[write]).not.toHaveBeenCalled()
    }
  })

  it.each(providers)('%s refuses a wrong state or an unknown starter', async (provider) => {
    const jar = {}
    signInAs('user-a')
    await start(provider, jar)
    expect(await finish(provider, jar, 'other')).toMatch(/_error=(invalid_state|state-mismatch)$/)
    expect(await finish(provider, { [`${provider}_oauth_state`]: 's' }, 's')).toMatch(
      /_error=(invalid_state|state-mismatch)$/
    )
    expect(h.fetch).not.toHaveBeenCalled()
  })

  // Garmin upserts the connection and never set the field.
  const others = providers.filter((provider) => provider !== 'garmin')
  it.each(others)('%s is not shown as synced before an import ran', async (provider) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const token = { access_token: 'a', refresh_token: 'r', expires_in: 3600, scope: 's' }
    const ids = { id: 1, user_id: 1, x_user_id: 1, userid: 1, userId: '1', athlete: { id: 1 } }
    h.fetch.mockImplementation(
      async () =>
        new Response(JSON.stringify({ ...token, ...ids, status: 0, body: { ...token, ...ids } }))
    )
    h.prisma.user.findUnique.mockResolvedValue({ id: 'user-a' })
    h.prisma.integration.create.mockResolvedValue({ id: 'int-1' })
    const jar = {}
    signInAs('user-a')

    await finish(provider, jar, await start(provider, jar))

    expect(h.prisma.integration.create).toHaveBeenCalledTimes(1)
    expect(h.prisma.integration.create.mock.calls[0]![0].data).not.toHaveProperty('lastSyncAt')
  })

  it.each(others)(
    '%s clears errorMessage when reconnecting an existing integration',
    async (provider) => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const token = { access_token: 'a', refresh_token: 'r', expires_in: 3600, scope: 's' }
      const ids = { id: 1, user_id: 1, x_user_id: 1, userid: 1, userId: '1', athlete: { id: 1 } }
      h.fetch.mockImplementation(
        async () =>
          new Response(JSON.stringify({ ...token, ...ids, status: 0, body: { ...token, ...ids } }))
      )
      h.prisma.user.findUnique.mockResolvedValue({ id: 'user-a' })
      h.prisma.integration.findFirst.mockResolvedValue({ id: 'int-1', userId: 'user-a', provider })
      h.prisma.integration.update.mockResolvedValue({ id: 'int-1' })
      const jar = {}
      signInAs('user-a')

      await finish(provider, jar, await start(provider, jar))

      expect(h.prisma.integration.update).toHaveBeenCalledTimes(1)
      expect(h.prisma.integration.update.mock.calls[0]![0].data.errorMessage).toBeNull()
    }
  )

  it.each(others)(
    '%s redirects with account-already-linked on external account conflict without leaking Prisma text',
    async (provider) => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const token = { access_token: 'a', refresh_token: 'r', expires_in: 3600, scope: 's' }
      const ids = { id: 1, user_id: 1, x_user_id: 1, userid: 1, userId: '1', athlete: { id: 1 } }
      h.fetch.mockImplementation(
        async () =>
          new Response(JSON.stringify({ ...token, ...ids, status: 0, body: { ...token, ...ids } }))
      )
      h.prisma.user.findUnique.mockResolvedValue({ id: 'user-a' })
      h.prisma.integration.findFirst.mockResolvedValue(null)
      h.prisma.integration.create.mockRejectedValue(
        Object.assign(
          new Error(
            'Invalid `prisma.integration.create()` invocation: Unique constraint failed on the constraint: `Integration_provider_externalUserId_key`'
          ),
          {
            code: 'P2002',
            meta: { target: ['provider', 'externalUserId'] },
            clientVersion: '7.10.1'
          }
        )
      )
      const jar = {}
      signInAs('user-a')

      const redirectUrl = await finish(provider, jar, await start(provider, jar))

      expect(redirectUrl).toContain(`${provider}_error=account-already-linked`)
      expect(redirectUrl).not.toContain('prisma')
    }
  )

  it.each(others)(
    '%s redirects with connection_failed on unexpected database errors without leaking Prisma text',
    async (provider) => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const token = { access_token: 'a', refresh_token: 'r', expires_in: 3600, scope: 's' }
      const ids = { id: 1, user_id: 1, x_user_id: 1, userid: 1, userId: '1', athlete: { id: 1 } }
      h.fetch.mockImplementation(
        async () =>
          new Response(JSON.stringify({ ...token, ...ids, status: 0, body: { ...token, ...ids } }))
      )
      h.prisma.user.findUnique.mockResolvedValue({ id: 'user-a' })
      h.prisma.integration.findFirst.mockResolvedValue(null)
      h.prisma.integration.create.mockRejectedValue(
        Object.assign(
          new Error('Invalid `prisma.integration.create()` invocation: connection lost'),
          {
            code: 'P1001',
            clientVersion: '7.10.1'
          }
        )
      )
      const jar = {}
      signInAs('user-a')

      const redirectUrl = await finish(provider, jar, await start(provider, jar))

      expect(redirectUrl).toContain(`${provider}_error=connection_failed`)
      expect(redirectUrl).not.toContain('prisma')
    }
  )
})
