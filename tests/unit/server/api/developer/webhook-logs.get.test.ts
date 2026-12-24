import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async () => ({ hello: 'world' }))
vi.stubGlobal('getRequestHeaders', (event: any) => event.headers)
vi.stubGlobal('getQuery', (event: any) => event.query)

const h = vi.hoisted(() => ({
  rows: [] as any[],
  userId: 'owner-1',
  // Two apps of different owners with the same name
  apps: [
    { id: 'app-1', clientId: 'client-1', name: 'Sync', ownerId: 'owner-1', webhookSecret: null },
    { id: 'app-2', clientId: 'client-2', name: 'Sync', ownerId: 'owner-2', webhookSecret: null }
  ]
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    oAuthApp: {
      findUnique: async ({ where }: any) => h.apps.find((app) => app.clientId === where.clientId)
    },
    webhookLog: {
      create: async ({ data }: any) => {
        h.rows.push(data)
        return data
      },
      findMany: async ({ where }: any) =>
        h.rows.filter(
          (row) =>
            row.provider === where.provider &&
            (!where.eventType ||
              (row.eventType.startsWith(where.eventType.startsWith) &&
                row.eventType.endsWith(where.eventType.endsWith)))
        )
    }
  }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: h.userId, isAdmin: false })
}))
vi.mock('../../../../../server/utils/coaching', () => ({ getEffectiveUserId: () => h.userId }))
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { getApp: async (id: string) => h.apps.find((app) => app.id === id) }
}))

const receive = (await import('../../../../../server/api/webhooks/oauth/[clientId].post'))
  .default as any
const list = (await import('../../../../../server/api/developer/apps/[id]/webhook-logs.get'))
  .default as any

const send = (clientId: string, headers = {}, query = {}) =>
  receive({ params: { clientId }, headers, query })
const logsOf = (id: string) => list({ params: { id }, context: {} })

describe('GET /api/developer/apps/:id/webhook-logs', () => {
  beforeEach(() => {
    h.rows = []
    h.userId = 'owner-1'
  })

  it('shows the rows of this app only, also after a rename', async () => {
    await send('client-1')
    await send('client-2')
    // From before the rows held the app id
    h.rows.push({ provider: 'oauth-generic', eventType: 'oauth:Sync' })
    h.apps[0]!.name = 'Renamed'

    const logs = await logsOf('app-1')

    h.apps[0]!.name = 'Sync'
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ eventType: 'oauth:Sync:app-1', payload: { hello: 'world' } })
  })

  it('shows only harmless header values, and no query values, of older rows', async () => {
    h.rows.push({
      provider: 'oauth-generic',
      eventType: 'oauth:Sync:app-1',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer private',
        cookie: 'private',
        'x-webhook-secret': 'private',
        'x-acme-hmac': 'private'
      },
      query: { secret: 'private', id: ['private'] }
    })

    const [log] = await logsOf('app-1')

    expect(JSON.stringify(log)).not.toContain('private')
    expect(log.headers).toEqual({
      'content-type': 'application/json',
      authorization: '[REDACTED]',
      cookie: '[REDACTED]',
      'x-webhook-secret': '[REDACTED]',
      'x-acme-hmac': '[REDACTED]'
    })
    expect(log.query).toEqual({ secret: '[REDACTED]', id: '[REDACTED]' })
  })

  it('refuses another owner', async () => {
    await expect(logsOf('app-2')).rejects.toMatchObject({ statusCode: 403 })
  })
})
