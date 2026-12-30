import bcrypt from 'bcrypt'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ prisma: {} as any }))
vi.mock('../../../../../server/utils/db', () => db)

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', (event: any) => event.body)
vi.stubGlobal('setResponseStatus', vi.fn())

const resource = 'https://app.example.com/mcp'
const future = new Date(Date.now() + 60_000)
const secret = 'right-secret'
const clientSecret = bcrypt.hashSync(secret, 4)

let app: any
let tokens: any[]
let warn: ReturnType<typeof vi.spyOn>

const find = (where: any) =>
  tokens.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value))
const token = (overrides = {}) => ({
  id: 'token_1',
  accessToken: 'access_1',
  refreshToken: 'refresh_1',
  accessTokenExpiresAt: new Date(0),
  refreshTokenExpiresAt: null,
  refreshTokenRotatedAt: null,
  clientAuthRequired: false,
  appId: 'app',
  userId: 'user',
  scopes: ['profile:read'],
  resource: null,
  ...overrides
})

async function refresh(body: Record<string, unknown> = {}) {
  const { default: handler } = await import('../../../../../server/api/oauth/token.post')
  return (handler as any)({
    body: { grant_type: 'refresh_token', refresh_token: 'refresh_1', client_id: 'client', ...body }
  })
}

beforeEach(() => {
  app = { id: 'app', clientId: 'client', clientSecret, isPublicClient: false }
  tokens = [token()]
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  warn.mockClear()
  db.prisma.oAuthApp = { findUnique: async () => app }
  db.prisma.oAuthToken = {
    findUnique: async ({ where }: any) => {
      const [row] = find(where)
      return row ? { ...row, app } : null
    },
    updateMany: async ({ where, data }: any) => {
      const rows = find(where)
      rows.forEach((row) => Object.assign(row, data))
      return { count: rows.length }
    },
    updateManyAndReturn: async ({ where, data }: any) =>
      find(where).map((row) => Object.assign(row, data)),
    create: async ({ data }: any) => {
      const row = token({ id: `token_${tokens.length + 1}`, ...data })
      tokens.push(row)
      return row
    },
    deleteMany: vi.fn()
  }
  db.prisma.$transaction = (run: any) => run(db.prisma)
})

describe('client authentication on refresh (CW-9)', () => {
  it('requires the secret from the first refresh that sent it', async () => {
    const write = vi.spyOn(db.prisma.oAuthToken, 'updateManyAndReturn')
    await expect(refresh({ client_secret: secret })).resolves.toHaveProperty('access_token')
    expect(write).toHaveBeenCalledTimes(1)
    expect(tokens[0].clientAuthRequired).toBe(true)

    const before = structuredClone(tokens)
    await expect(refresh()).resolves.toMatchObject({ error: 'invalid_client' })
    expect(tokens).toEqual(before)

    await expect(refresh({ client_secret: secret })).resolves.toHaveProperty('access_token')
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([false, true])('refuses a wrong secret (required before: %s)', async (required) => {
    tokens = [token({ clientAuthRequired: required })]
    const before = structuredClone(tokens)

    await expect(refresh({ client_secret: 'wrong' })).resolves.toMatchObject({
      error: 'invalid_client'
    })
    expect(tokens).toEqual(before)
  })

  it('keeps serving a confidential client that never sent its secret, and reports it', async () => {
    const result = await refresh()

    expect(result).toMatchObject({ refresh_token: 'refresh_1' })
    expect(tokens[0].clientAuthRequired).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![1]).toEqual({ appId: 'app' })
  })

  it.each([false, true])(
    'keeps serving public clients without a warning (flag: %s)',
    async (flag) => {
      app.isPublicClient = true
      tokens = [token({ clientAuthRequired: flag })]

      await expect(refresh()).resolves.toHaveProperty('access_token')
      expect(tokens[0].clientAuthRequired).toBe(flag)
      expect(warn).not.toHaveBeenCalled()
    }
  )

  it('issues nothing when a refresh with the secret finishes in between', async () => {
    const read = db.prisma.oAuthToken.findUnique
    db.prisma.oAuthToken.findUnique = async (args: any) => {
      const row = await read(args)
      tokens[0].clientAuthRequired = true
      return row
    }

    await expect(refresh()).resolves.toMatchObject({ error: 'invalid_client' })
    expect(tokens[0].accessToken).toBe('access_1')
  })

  it('carries the requirement over to a rotated MCP token', async () => {
    tokens = [token({ resource, refreshTokenExpiresAt: future })]

    const first = await refresh({ resource, client_secret: secret })
    expect(tokens.map((row) => row.clientAuthRequired)).toEqual([true, true])

    for (const refresh_token of ['refresh_1', first.refresh_token]) {
      await expect(refresh({ resource, refresh_token })).resolves.toMatchObject({
        error: 'invalid_client'
      })
    }
    expect(tokens).toHaveLength(2)
    expect(db.prisma.oAuthToken.deleteMany).not.toHaveBeenCalled()

    await refresh({ resource, refresh_token: first.refresh_token, client_secret: secret })
    expect(tokens[2].clientAuthRequired).toBe(true)
  })
})
