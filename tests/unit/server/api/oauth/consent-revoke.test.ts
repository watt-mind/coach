import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, requireAuth, getServerSession, logAction, publish } = vi.hoisted(() => ({
  db: { prisma: {} as any },
  requireAuth: vi.fn(),
  getServerSession: vi.fn(),
  logAction: vi.fn(),
  publish: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => db)
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth }))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction }))
vi.mock('../../../../../server/utils/realtime-bus', () => ({ publishRealtimeEvent: publish }))
vi.mock('#app/composables/ssr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#app/composables/ssr')>()),
  setResponseStatus: (event: any, status: number) => {
    event.status = status
  }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', (event: any) => event.body)
vi.stubGlobal('setResponseStatus', (event: any, status: number) => {
  event.status = status
})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.params[key])
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

type Row = { userId: string; appId: string; [key: string]: any }
type Store = { codes: Row[]; tokens: Row[]; consents: Row[] }

let store: Store
let calls: string[]
let failOn: string | null

const grant = (userId: string, appId: string): Row => ({ userId, appId })

function removeMany(table: keyof Store) {
  return ({ where }: any) => {
    // Lazy like a Prisma promise, so the same double works inside and outside a transaction.
    const run = () => {
      calls.push(table)
      if (failOn === table) throw new Error('connection lost')
      const keep = store[table].filter(
        (row) =>
          row.userId !== where.userId ||
          row.appId !== where.appId ||
          (where.code && row.code !== where.code)
      )
      const count = store[table].length - keep.length
      store[table] = keep
      return { count }
    }
    return {
      then: (resolve: any, reject: any) => Promise.resolve().then(run).then(resolve, reject)
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  calls = []
  failOn = null
  requireAuth.mockResolvedValue({ id: 'user-1' })
  const rows = () => [grant('user-1', 'app-1'), grant('user-2', 'app-1'), grant('user-1', 'app-2')]
  store = {
    codes: rows().map((row, index) => ({
      ...row,
      code: `code-${index}`,
      scopes: ['profile:read', 'offline_access'],
      redirectUri: 'https://example.com/cb',
      codeChallenge: null,
      expiresAt: new Date(Date.now() + 60_000),
      app: { id: row.appId, clientId: 'client', isPublicClient: false }
    })),
    tokens: rows(),
    consents: rows()
  }
  Object.assign(db.prisma, {
    oAuthAuthCode: {
      deleteMany: removeMany('codes'),
      findUnique: async ({ where }: any) =>
        store.codes.find((row) => row.code === where.code) ?? null
    },
    oAuthToken: {
      deleteMany: removeMany('tokens'),
      create: async ({ data }: any) => {
        store.tokens.push(data)
        return data
      }
    },
    oAuthConsent: {
      deleteMany: removeMany('consents'),
      delete: async ({ where }: any) => {
        const { count } = await (removeMany('consents') as any)({ where: where.userId_appId })
        if (!count) throw new Error('Record not found')
      },
      upsert: async ({ create }: any) => {
        store.consents.push(create)
      }
    },
    $transaction: async (work: any) => {
      const before = structuredClone(store)
      try {
        if (typeof work === 'function') return await work(db.prisma)
        const results = []
        for (const operation of work) results.push(await operation)
        return results
      } catch (error) {
        store = before
        throw error
      }
    }
  })
})

async function revoke(appId = 'app-1') {
  const { default: handler } =
    await import('../../../../../server/api/oauth/consents/[appId].delete')
  return handler({ params: { appId } } as any)
}

const owners = (table: keyof Store) => store[table].map((row) => `${row.userId}/${row.appId}`)

describe('DELETE /api/oauth/consents/[appId]', () => {
  it('removes codes, tokens and consent in that order and leaves other grants alone', async () => {
    await expect(revoke()).resolves.toEqual({ success: true })

    expect(calls).toEqual(['codes', 'tokens', 'tokens', 'consents'])
    for (const table of ['codes', 'tokens', 'consents'] as const) {
      expect(owners(table)).toEqual(['user-2/app-1', 'user-1/app-2'])
    }
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'OAUTH_ACCESS_REVOKED', resourceId: 'app-1' })
    )
  })

  it('answers invalid_grant for a code issued before the revoke', async () => {
    await revoke()

    const { default: exchange } = await import('../../../../../server/api/oauth/token.post')
    const { oauthRepository } =
      await import('../../../../../server/utils/repositories/oauthRepository')
    vi.spyOn(oauthRepository, 'verifyClient').mockResolvedValue({ id: 'app-1' } as any)
    const result = await exchange({
      body: {
        grant_type: 'authorization_code',
        code: 'code-0',
        client_id: 'client',
        client_secret: 'secret'
      }
    } as any)

    expect(result).toMatchObject({ error: 'invalid_grant' })
    expect(owners('tokens')).not.toContain('user-1/app-1')
    expect(owners('consents')).not.toContain('user-1/app-1')
  })

  it('closes the open connections of the app on every instance, after the tokens are gone', async () => {
    publish.mockImplementation(async () => void calls.push('published'))
    await revoke()
    expect(calls.at(-1)).toBe('published')
    expect(publish).toHaveBeenCalledExactlyOnceWith('user-1', {
      type: 'app_access_revoked',
      appId: 'app-1'
    })
  })

  it('answers 404 without a consent but still removes codes and tokens', async () => {
    store.consents = []

    await expect(revoke()).rejects.toMatchObject({ statusCode: 404 })

    expect(owners('codes')).not.toContain('user-1/app-1')
    expect(owners('tokens')).not.toContain('user-1/app-1')
    expect(logAction).not.toHaveBeenCalled()
  })

  it('answers 403 while a coach acts as the athlete and keeps every row', async () => {
    getServerSession.mockResolvedValueOnce({ user: { id: 'user-1', isCoaching: true } })

    await expect(revoke()).rejects.toMatchObject({ statusCode: 403 })

    expect(calls).toEqual([])
  })

  it('passes database errors through and keeps every row', async () => {
    failOn = 'tokens'

    const error = await revoke().catch((err: any) => err)

    expect(error.message).toBe('connection lost')
    expect(publish).not.toHaveBeenCalled()
    expect(error.statusCode).toBeUndefined()
    expect(owners('codes')).toContain('user-1/app-1')
    expect(owners('consents')).toContain('user-1/app-1')
  })
})
