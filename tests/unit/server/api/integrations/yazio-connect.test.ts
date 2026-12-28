import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ingestYazioTask } from '../../../../../trigger/ingest-yazio'
import { decryptCredential } from '../../../../../server/utils/credential-encryption'
import { UserUniverseCollector } from '../../../../../server/utils/data-management/collector'

const PASSWORD = 'pa55-word'
const mocks = vi.hoisted(() => ({
  row: null as any,
  clients: [] as any[],
  summary: vi.fn(),
  upsert: vi.fn(),
  log: vi.fn()
}))
const prisma = vi.hoisted(() => ({
  integration: {
    findUnique: vi.fn(async () => ({ ...mocks.row })),
    findMany: vi.fn(async () => [{ ...mocks.row }]),
    update: vi.fn(async ({ data }: any) => Object.assign(mocks.row, data)),
    updateMany: vi.fn(async ({ where, data }: any) => {
      if (mocks.row.refreshToken !== where.refreshToken) return { count: 0 }
      Object.assign(mocks.row, data)
      return { count: 1 }
    }),
    upsert: mocks.upsert
  },
  nutrition: { findUnique: vi.fn(async () => null) }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('prisma', prisma)
vi.mock('../../../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: (config: any) => config,
  logger: { log: mocks.log, warn: mocks.log, error: mocks.log }
}))
vi.mock('yazio', () => ({
  Yazio: class {
    user = {
      getDailySummary: mocks.summary,
      getConsumedItems: async () => ({ products: [], simple_products: [], recipe_portions: [] })
    }
    constructor(options: any) {
      mocks.clients.push(options.credentials)
    }
  }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))

const connect = async (password: unknown = PASSWORD) => {
  const handler = (await import('../../../../../server/api/integrations/yazio/connect.post'))
    .default
  return handler({ body: { username: 'athlete', password } } as any)
}
const sync = () =>
  (ingestYazioTask as any).run({
    userId: 'user-1',
    startDate: '2026-01-01',
    endDate: '2026-01-01'
  })
const output = () =>
  JSON.stringify(
    [mocks.log, console.log, console.warn, console.error].flatMap((fn: any) => fn.mock.calls),
    (_key, value) => (value instanceof Error ? `${value.message} ${value.stack}` : value)
  )

beforeEach(() => {
  vi.clearAllMocks()
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {})
  }
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', 'key')
  vi.stubEnv('INTERNAL_API_TOKEN', '')
  mocks.clients = []
  mocks.row = { id: 'yazio-1', provider: 'yazio', accessToken: 'athlete', refreshToken: PASSWORD }
  mocks.summary.mockResolvedValue({})
  mocks.upsert.mockImplementation(async ({ create }: any) =>
    Object.assign(mocks.row, { errorMessage: null, ...create })
  )
})
afterEach(() => vi.unstubAllEnvs())

describe('connecting Yazio', () => {
  it('stores the password encrypted and the username readable', async () => {
    const response = await connect()

    const { create, update } = mocks.upsert.mock.calls[0]![0]
    for (const data of [create, update]) {
      expect(data.accessToken).toBe('athlete')
      expect(data.refreshToken).toMatch(/^enc:v1:/)
      expect(decryptCredential(data.refreshToken)).toBe(PASSWORD)
    }
    expect(mocks.clients).toEqual([{ username: 'athlete', password: PASSWORD }])
    expect(response).toEqual({ success: true, integrationId: 'yazio-1' })
  })

  it('works without a key and warns', async () => {
    vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', '')
    await expect(connect()).resolves.toMatchObject({ success: true })
    expect(mocks.row.refreshToken).toBe(PASSWORD)
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(output()).not.toContain(PASSWORD)
  })

  it('does not log the credentials of a rejected connection', async () => {
    mocks.summary.mockRejectedValue(
      Object.assign(new Error('401'), { request: { body: { password: PASSWORD } } })
    )
    await expect(connect()).rejects.toMatchObject({ statusCode: 401 })
    expect(output()).not.toContain(PASSWORD)
  })

  it('refuses a password that is not text', async () => {
    await expect(connect(12345)).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('syncing Yazio', () => {
  it('reads an encrypted password and leaves it unchanged', async () => {
    await connect()
    const stored = mocks.row.refreshToken
    mocks.clients = []
    await expect(sync()).resolves.toMatchObject({ success: true })
    expect(mocks.clients[0].password).toBe(PASSWORD)
    expect(mocks.row.refreshToken).toBe(stored)
    expect(output()).not.toContain(stored)
  })

  it('encrypts a password stored before, after it has worked', async () => {
    await expect(sync()).resolves.toMatchObject({ success: true })
    expect(mocks.clients[0].password).toBe(PASSWORD)
    expect(mocks.row.refreshToken).toMatch(/^enc:v1:/)
    expect(decryptCredential(mocks.row.refreshToken)).toBe(PASSWORD)
    expect(output()).not.toContain(PASSWORD)
  })

  it('leaves the stored password alone when no date could be read', async () => {
    mocks.summary.mockRejectedValue(new Error('Unauthorized'))
    await expect(sync()).rejects.toThrow('Unauthorized')
    expect(mocks.row.refreshToken).toBe(PASSWORD)
  })

  it('does not overwrite a password changed during the sync', async () => {
    mocks.summary.mockImplementation(async () => {
      mocks.row.refreshToken = 'changed'
      return {}
    })
    await sync()
    expect(mocks.row.refreshToken).toBe('changed')
  })

  it('asks to reconnect when the password cannot be decrypted', async () => {
    await connect()
    const stored = mocks.row.refreshToken
    vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', 'other')
    await expect(sync()).rejects.toThrow('Please reconnect Yazio')
    expect(mocks.row).toMatchObject({
      syncStatus: 'FAILED',
      errorMessage: expect.stringContaining('Please reconnect Yazio')
    })
    expect(mocks.row.errorMessage).not.toContain(stored)
    expect(output()).not.toContain(stored)
  })
})

it('leaves the stored password out of the data export', async () => {
  const empty = { findMany: async () => [] }
  const client = {
    integration: prisma.integration,
    shareToken: empty,
    userNotification: empty,
    syncQueue: empty,
    auditLog: empty,
    bugReport: empty,
    supportMessage: empty
  }
  const { integrations } = await new UserUniverseCollector(client as any, 'user-1').collectSystem()
  expect(integrations).toHaveLength(1)
  expect(integrations[0]).not.toHaveProperty('refreshToken')
  expect(JSON.stringify(integrations)).not.toContain(PASSWORD)
})
