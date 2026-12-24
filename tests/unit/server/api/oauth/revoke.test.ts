import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import bcrypt from 'bcrypt'
import { createApp, readBody, setResponseStatus, toNodeListener } from 'h3'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { db, logAction } = vi.hoisted(() => ({ db: { prisma: {} as any }, logAction: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => db)
vi.mock('../../../../../server/utils/audit', () => ({ logAction }))
vi.mock('#app/composables/ssr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#app/composables/ssr')>()),
  setResponseStatus
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('setResponseStatus', setResponseStatus)

const secret = 'right-secret'
let apps: any[]
let tokens: any[]
let server: Server
let url: string

beforeAll(async () => {
  const clientSecret = await bcrypt.hash(secret, 4)
  apps = [
    { id: 'app-public', clientId: 'mobile', isPublicClient: true, clientSecret },
    { id: 'app-confidential', clientId: 'partner', isPublicClient: false, clientSecret }
  ]
  const { default: handler } = await import('../../../../../server/api/oauth/revoke.post')
  // Real HTTP, so form and JSON bodies are parsed the way they are in production.
  const app = createApp()
  app.use('/', handler as any)
  server = createServer(toNodeListener(app))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

afterAll(() => {
  server.close()
})

beforeEach(() => {
  vi.clearAllMocks()
  tokens = ['public', 'confidential'].map((kind) => ({
    id: `token-${kind}`,
    userId: 'user-1',
    appId: `app-${kind}`,
    accessToken: `access-${kind}`,
    refreshToken: `refresh-${kind}`
  }))
  Object.assign(db.prisma, {
    oAuthApp: {
      findUnique: async ({ where }: any) =>
        apps.find((app) => app.clientId === where.clientId) ?? null
    },
    oAuthToken: {
      findUnique: async ({ where }: any) => {
        const [key, value] = Object.entries(where)[0]!
        const token = tokens.find((row) => row[key] === value)
        return token ? { ...token, app: apps.find((app) => app.id === token.appId) } : null
      },
      delete: async ({ where }: any) => {
        const token = tokens.find((row) => row.id === where.id)
        tokens = tokens.filter((row) => row !== token)
        return token
      }
    }
  })
})

const form = (body: Record<string, string>) =>
  fetch(url, { method: 'POST', body: new URLSearchParams(body) })
const json = (body: Record<string, string>) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })

describe.each([
  ['form-encoded', form],
  ['JSON', json]
])('POST /api/oauth/revoke (%s)', (_name, post) => {
  it.each([
    ['the mobile sign-out request', 'public', { token: 'refresh-public', client_id: 'mobile' }],
    ['a public access token', 'public', { token: 'access-public', client_id: 'mobile' }],
    [
      'a public client that also sends a secret',
      'public',
      { token: 'refresh-public', client_id: 'mobile', client_secret: 'anything' }
    ],
    [
      'a confidential client with its secret',
      'confidential',
      { token: 'access-confidential', client_id: 'partner', client_secret: secret }
    ],
    ['a request without credentials', 'confidential', { token: 'refresh-confidential' }]
  ])('revokes for %s', async (_case, kind, body) => {
    const response = await post({ ...body, token_type_hint: 'refresh_token' })

    expect(response.status).toBe(200)
    expect(tokens.map((token) => token.id)).not.toContain(`token-${kind}`)
    expect(tokens).toHaveLength(1)
    expect(logAction).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'a wrong secret',
      401,
      { token: 'access-confidential', client_id: 'partner', client_secret: 'no' }
    ],
    ['an unknown client', 401, { token: 'access-public', client_id: 'gone', client_secret: 'no' }],
    ['the client_id of another app', 200, { token: 'access-confidential', client_id: 'mobile' }],
    [
      'the valid credentials of another app',
      200,
      { token: 'access-public', client_id: 'partner', client_secret: secret }
    ],
    ['an unknown token', 200, { token: 'unknown', client_id: 'mobile' }]
  ])('revokes nothing for %s', async (_case, status, body) => {
    const response = await post(body)

    expect(response.status).toBe(status)
    if (status === 401) {
      expect(await response.json()).toMatchObject({ error: 'invalid_client' })
    }
    expect(tokens).toHaveLength(2)
    expect(logAction).not.toHaveBeenCalled()
  })
})
