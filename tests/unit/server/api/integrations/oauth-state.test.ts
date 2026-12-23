import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const setCookie = vi.fn()
  const globals: Record<string, any> = {
    defineEventHandler: (handler: unknown) => handler,
    defineRouteMeta: () => {},
    useRuntimeConfig: () => ({ public: { siteUrl: 'https://coachwatts.com' } }),
    createError: (error: any) => Object.assign(new Error(error.message), error),
    sendRedirect: (_event: unknown, url: string) => url,
    setCookie
  }
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
  return { setCookie, globals }
})

vi.mock('#imports', () => h.globals)
vi.mock('h3', async (importOriginal) => ({ ...(await importOriginal<any>()), ...h.globals }))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: h.globals.useRuntimeConfig }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1', email: 'athlete@example.com' } })
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: async () => ({}) }))

const providers = [
  'fitbit',
  'garmin',
  'oura',
  'polar',
  'rouvy',
  'strava',
  'ultrahuman',
  'wahoo',
  'whoop',
  'withings'
]
const handlers = import.meta.glob('../../../../../server/api/integrations/*/authorize.get.ts')

describe('OAuth state when connecting an integration (CW-1132)', () => {
  beforeEach(() => {
    h.setCookie.mockClear()
    vi.spyOn(Math, 'random').mockReturnValue(0.123456789)
  })

  it('covers every provider with an authorize route', () => {
    expect(Object.keys(handlers).map((file) => file.split('/').at(-2))).toEqual(providers)
  })

  it.each(providers)('%s sends a fresh random state and remembers it', async (provider) => {
    vi.stubEnv(`${provider.toUpperCase()}_CLIENT_ID`, 'client')
    const file = Object.keys(handlers).find((name) => name.includes(`/${provider}/`))!
    const { default: handler } = (await handlers[file]!()) as any

    const states = []
    for (let i = 0; i < 2; i++) {
      h.setCookie.mockClear()
      const url = new URL(await handler({ context: {} }))
      const state = url.searchParams.get('state')
      expect(state).toMatch(/^[0-9a-f]{64}$/)
      expect(h.setCookie.mock.calls.find((call) => call[1] === `${provider}_oauth_state`)![2]).toBe(
        state
      )
      states.push(state)
    }
    expect(states[0]).not.toBe(states[1])
  })
})
