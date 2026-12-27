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
    integration: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() }
  }
  globals.prisma = prisma
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
  return { globals, prisma, getServerSession: vi.fn(), fetch: vi.fn() }
})

vi.mock('#imports', () => h.globals)
vi.mock('h3', async (importOriginal) => ({ ...(await importOriginal<any>()), ...h.globals }))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: h.globals.useRuntimeConfig }))
vi.mock('../../../../../../server/utils/db', () => ({ prisma: h.prisma }))
vi.mock('../../../../../../server/utils/session', () => ({ getServerSession: h.getServerSession }))
vi.mock('../../../../../../server/utils/fitbit-subscriptions', () => ({
  ensureFitbitWebhookSubscriptions: vi.fn(async () => ({ failed: [] })),
  subscribeFitbitWebhooks: vi.fn(async () => ({ failed: [] }))
}))

const signInAs = (id: string) =>
  h.getServerSession.mockResolvedValue({ user: { id, email: `${id}@example.com` } })

const start = async (jar: Record<string, string>) => {
  const { default: handler } =
    (await import('../../../../../../server/api/integrations/fitbit/authorize.get')) as any
  return new URL(await handler({ jar })).searchParams.get('state')
}
const finish = async (jar: Record<string, string>, state: string | null) => {
  const { default: handler } =
    (await import('../../../../../../server/api/integrations/fitbit/callback.get')) as any
  return handler({ jar, query: { code: 'code', state } })
}

describe('Fitbit authorization belongs to the account that started it (CW-996)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('FITBIT_CLIENT_ID', 'client')
    vi.stubEnv('FITBIT_CLIENT_SECRET', 'secret')
    vi.stubGlobal('fetch', h.fetch)
    h.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'at', refresh_token: 'rt', expires_in: 60, user_id: 'f' })
    })
    h.prisma.user.findUnique.mockImplementation(async ({ where }: any) => ({
      id: where.email.split('@')[0]
    }))
    h.prisma.integration.findFirst.mockResolvedValue(null)
    h.prisma.integration.create.mockImplementation(async ({ data }: any) => ({
      id: 'int-created',
      ...data
    }))
    h.prisma.integration.update.mockImplementation(async ({ where, data }: any) => ({
      id: where.id,
      ...data
    }))
  })

  it('connects the account that started the authorization', async () => {
    const jar = {}
    signInAs('user-a')
    const state = await start(jar)

    expect(await finish(jar, state)).toBe('/settings?fitbit_success=true')
    expect(h.prisma.integration.create.mock.calls[0]![0].data.userId).toBe('user-a')
    expect(jar).toEqual({})
  })

  it.each([null, { id: 'existing' }])(
    'stores nothing after switching accounts (existing connection: %s)',
    async (existing) => {
      h.prisma.integration.findFirst.mockResolvedValue(existing)
      const jar = {}
      signInAs('user-a')
      const state = await start(jar)
      signInAs('user-b')

      expect(await finish(jar, state)).toBe('/settings?fitbit_error=invalid_state')
      expect(h.fetch).not.toHaveBeenCalled()
      expect(h.prisma.integration.create).not.toHaveBeenCalled()
      expect(h.prisma.integration.update).not.toHaveBeenCalled()
      expect(jar).toEqual({})
    }
  )

  it('refuses a callback without a recorded account', async () => {
    signInAs('user-a')
    expect(await finish({ fitbit_oauth_state: 's' }, 's')).toBe(
      '/settings?fitbit_error=invalid_state'
    )
    expect(h.fetch).not.toHaveBeenCalled()
  })
})
