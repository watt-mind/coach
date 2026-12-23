import {
  createApp,
  createError,
  createRouter,
  defineEventHandler,
  getQuery,
  getRequestURL,
  readBody,
  toWebHandler
} from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  tokens: [] as Array<{ identifier: string; token: string; expires: Date }>,
  sessions: [] as Array<{ sessionToken: string; userId: string; expires: Date }>,
  users: {} as Record<string, any>
}))

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    (!where.token || row.token === where.token) &&
    (typeof where.identifier === 'string'
      ? row.identifier === where.identifier
      : row.identifier.startsWith(where.identifier.startsWith)) &&
    (!where.expires || row.expires < where.expires.lt)
  return {
    prisma: {
      verificationToken: {
        findFirst: async ({ where }: any) => db.tokens.find((row) => matches(row, where)) ?? null,
        create: async ({ data }: any) => void db.tokens.push(data),
        deleteMany: async ({ where }: any) => {
          const before = db.tokens.length
          db.tokens = db.tokens.filter((row) => !matches(row, where))
          return { count: before - db.tokens.length }
        }
      },
      session: {
        findUnique: async ({ where }: any) => {
          const row = db.sessions.find((s) => s.sessionToken === where.sessionToken)
          return row ? { ...row, user: db.users[row.userId] } : null
        },
        create: async ({ data }: any) => void db.sessions.push(data)
      },
      user: { findUnique: async ({ where }: any) => db.users[where.id] ?? null }
    }
  }
})

const origin = 'https://app.example.com'
const routes = '/api/auth/app-web-handoff'
const sessionCookie = '__Secure-next-auth.session-token'
let send: (request: Request) => Promise<Response>

beforeAll(async () => {
  for (const [name, value] of Object.entries({
    createError,
    defineEventHandler,
    getQuery,
    getRequestURL,
    readBody,
    defineRouteMeta: () => {},
    useRuntimeConfig: () => ({ public: { siteUrl: origin } })
  })) {
    vi.stubGlobal(name, value)
  }
  const dir = '../../../../../server/api/auth/app-web-handoff'
  const router = createRouter()
    .get(`${routes}/consume`, (await import(`${dir}/consume.get.ts`)).default)
    .get(`${routes}/pending`, (await import(`${dir}/pending.get.ts`)).default)
    .post(`${routes}/confirm`, (await import(`${dir}/confirm.post.ts`)).default)
    .post(`${routes}/cancel`, (await import(`${dir}/cancel.post.ts`)).default)
  send = toWebHandler(createApp().use(router)) as any
})

const minute = 60_000
beforeEach(() => {
  db.users = {
    app: { id: 'app', name: 'App User', email: 'app@example.com', deactivatedAt: null },
    web: { id: 'web', name: 'Web User', email: 'web@example.com', deactivatedAt: null }
  }
  db.sessions = [
    { sessionToken: 'web-session', userId: 'web', expires: new Date(Date.now() + minute) },
    { sessionToken: 'app-session', userId: 'app', expires: new Date(Date.now() + minute) }
  ]
  db.tokens = [
    { identifier: 'app-web-handoff:app', token: 'code', expires: new Date(Date.now() + minute) }
  ]
})

function request(path: string, init: { cookie?: string; body?: any; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'x-forwarded-proto': 'https' }
  if (init.cookie) headers.cookie = init.cookie
  if (init.body) headers['content-type'] = 'application/json'
  if (init.origin !== null) headers.origin = init.origin ?? origin
  return send(
    new Request(`${origin}${routes}/${path}`, {
      method: init.body ? 'POST' : 'GET',
      headers,
      body: init.body && JSON.stringify(init.body)
    })
  )
}
const consume = (cookie?: string, code = 'code') =>
  request(`consume?code=${code}&returnTo=${encodeURIComponent('/nutrition?d=1')}`, { cookie })

async function openLink(cookie?: string) {
  const response = await consume(cookie)
  return response.headers.getSetCookie()[0]!.split(';')[0]!
}
const continueBody = { userId: 'app', returnTo: '/nutrition?d=1' }

describe('app→web handoff confirmation (CW-980)', () => {
  it.each([undefined, `${sessionCookie}=web-session`])(
    'opening a link only asks for confirmation (%s)',
    async (cookie) => {
      const response = await consume(cookie)
      const [pending, ...others] = response.headers.getSetCookie()

      expect(response.headers.get('location')).toBe(
        `${origin}/auth/handoff?returnTo=%2Fnutrition%3Fd%3D1`
      )
      expect(others).toEqual([])
      expect(pending).toMatch(/^app-web-handoff-pending=/)
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) expect(pending).toContain(flag)
      expect(db.sessions).toHaveLength(2)
      expect(db.tokens.map((row) => row.identifier)).toEqual(['app-web-handoff-pending:app'])
    }
  )

  it('goes straight on when already signed in as that user', async () => {
    const response = await consume(`${sessionCookie}=app-session`)
    expect(response.headers.get('location')).toBe(`${origin}/nutrition?d=1`)
    expect(response.headers.getSetCookie()).toEqual([])
    expect(db.sessions).toHaveLength(2)
    expect(db.tokens).toEqual([])
  })

  it('sends invalid and used codes to login', async () => {
    const login = `${origin}/login?callbackUrl=%2Fnutrition%3Fd%3D1`
    expect((await consume(undefined, 'other')).headers.get('location')).toBe(login)
    await consume()
    expect((await consume()).headers.get('location')).toBe(login)
  })

  it('does not accept the pending value as a code', async () => {
    const value = (await openLink()).split('=')[1]!
    expect((await consume(undefined, value)).headers.get('location')).toContain('/login?')
  })

  it('shows the account and the one it replaces', async () => {
    const cookie = await openLink()
    expect(await (await request('pending', { cookie })).json()).toEqual({
      user: { id: 'app', name: 'App User', email: 'app@example.com' },
      replaces: null
    })
    const signedIn = await request('pending', { cookie: `${cookie}; ${sessionCookie}=web-session` })
    expect((await signedIn.json()).replaces).toEqual({ name: 'Web User', email: 'web@example.com' })
    expect((await request('pending')).status).toBe(404)
  })

  it('creates one session on Continue, once', async () => {
    const cookie = await openLink()
    const response = await request('confirm', { cookie, body: continueBody })

    expect(await response.json()).toEqual({ url: `${origin}/nutrition?d=1` })
    expect(db.sessions.slice(2)).toEqual([expect.objectContaining({ userId: 'app' })])
    expect(response.headers.getSetCookie().join('\n')).toContain(
      `${sessionCookie}=${db.sessions[2]!.sessionToken}`
    )

    expect((await request('confirm', { cookie, body: continueBody })).status).toBe(401)
    expect(db.sessions).toHaveLength(3)
  })

  it('sanitizes returnTo on Continue', async () => {
    const cookie = await openLink()
    const body = { userId: 'app', returnTo: 'https://elsewhere.example/' }
    expect(await (await request('confirm', { cookie, body })).json()).toEqual({ url: `${origin}/` })
  })

  it.each([
    ['no cookie', { cookie: undefined }, 401],
    ['another origin', { origin: 'https://elsewhere.example' }, 403],
    ['no origin', { origin: null }, 403],
    ['another account than shown', { body: { userId: 'web' } }, 409]
  ])('refuses Continue with %s', async (_name, override, status) => {
    const cookie = await openLink()
    const init = { cookie, body: continueBody, ...(override as any) }
    const response = await request('confirm', init)
    expect(response.status).toBe(status)
    expect(db.sessions).toHaveLength(2)
  })

  it.each([
    ['expired', () => (db.tokens[0]!.expires = new Date(Date.now() - 1))],
    ['deactivated meanwhile', () => (db.users.app.deactivatedAt = new Date())]
  ])('refuses Continue when %s', async (_name, change) => {
    const cookie = await openLink()
    change()
    expect((await request('pending', { cookie })).status).toBe(404)
    expect((await request('confirm', { cookie, body: continueBody })).status).toBe(401)
    expect(db.sessions).toHaveLength(2)
  })

  it('Cancel discards the pending sign-in and keeps the session', async () => {
    const cookie = await openLink(`${sessionCookie}=web-session`)
    const response = await request('cancel', {
      cookie: `${cookie}; ${sessionCookie}=web-session`,
      body: {}
    })
    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie().join('\n')).not.toContain(sessionCookie)
    expect(db.tokens).toEqual([])
    expect(db.sessions).toHaveLength(2)
    expect((await request('confirm', { cookie, body: continueBody })).status).toBe(401)
  })
})
