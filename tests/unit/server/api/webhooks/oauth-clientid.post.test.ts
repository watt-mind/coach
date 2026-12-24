import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWebhookJob, type ClaimedWebhookLog } from '../../../../../cli/worker/start'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getRouterParam', (event: any, name: string) => event?.params?.[name])
vi.stubGlobal('readBody', async (event: any) => event?.body)
vi.stubGlobal('getRequestHeaders', (event: any) => event?.headers || {})
vi.stubGlobal('getQuery', (event: any) => event?.query || {})
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  // @ts-expect-error test helper property
  error.statusCode = err.statusCode
  return error
})

const oAuthAppFindUnique = vi.fn()
const webhookLogCreate = vi.fn()
const webhookLogUpdate = vi.fn()

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    oAuthApp: {
      findUnique: (...args: unknown[]) => oAuthAppFindUnique(...args)
    },
    webhookLog: {
      create: (...args: unknown[]) => webhookLogCreate(...args),
      update: (...args: unknown[]) => webhookLogUpdate(...args)
    }
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/webhooks/oauth/[clientId].post')
  return mod.default
}

/**
 * Reproduce what the worker's atomic claim returns for the row the handler just
 * persisted. `claimPendingWebhookLogs` flips PENDING -> QUEUED in one statement
 * and RETURNs exactly these columns, so whatever the handler wrote in its
 * *first* statement is all the worker will ever see.
 */
const claimRowFrom = (createArgs: any): ClaimedWebhookLog => ({
  id: 'log-1',
  provider: createArgs.data.provider,
  eventType: createArgs.data.eventType ?? null,
  payload: createArgs.data.payload ?? null,
  headers: createArgs.data.headers ?? null,
  query: createArgs.data.query ?? null,
  secretStatus: createArgs.data.secretStatus ?? null
})

const buildEvent = (overrides: Record<string, any> = {}) => ({
  params: { clientId: 'client-abc' },
  body: { hello: 'world' },
  headers: {},
  query: {},
  ...overrides
})

describe('POST /api/webhooks/oauth/[clientId]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    webhookLogCreate.mockImplementation(async (args: any) => ({ id: 'log-1', ...args.data }))
    oAuthAppFindUnique.mockResolvedValue({
      id: 'app-1',
      clientId: 'client-abc',
      name: 'withings',
      webhookSecret: 'super-secret'
    })
  })

  it('404s when the application is unknown', async () => {
    oAuthAppFindUnique.mockResolvedValue(null)
    const handler = await getHandler()

    await expect(handler(buildEvent() as any)).rejects.toMatchObject({
      statusCode: 404
    })
    expect(webhookLogCreate).not.toHaveBeenCalled()
  })

  it('persists eventType and the secret result in a single statement (CW-503)', async () => {
    const handler = await getHandler()

    await handler(buildEvent({ headers: { 'x-webhook-secret': 'super-secret' } }) as any)

    expect(webhookLogCreate).toHaveBeenCalledTimes(1)
    // The corrective second write is what CW-503 removes - there must be no
    // window in which a poll can observe the intermediate row.
    expect(webhookLogUpdate).not.toHaveBeenCalled()

    expect(webhookLogCreate.mock.calls[0]![0].data).toMatchObject({
      provider: 'oauth-generic',
      eventType: 'oauth:withings:app-1',
      secretStatus: 'SECRET_MATCHED',
      status: 'PENDING'
    })
  })

  it('a row claimed with no follow-up write still yields the right appName and secretMatched', async () => {
    const handler = await getHandler()

    await handler(buildEvent({ headers: { 'x-webhook-secret': 'super-secret' } }) as any)

    // Simulate the worker poller landing immediately after the create, i.e. the
    // exact window that previously produced appName 'unknown' / secretMatched false.
    const claimed = claimRowFrom(webhookLogCreate.mock.calls[0]![0])
    const { queueJobName, jobData } = buildWebhookJob(claimed)

    expect(queueJobName).toBe('oauth-webhook')
    expect(jobData).toMatchObject({
      provider: 'oauth-generic',
      type: 'oauth:withings:app-1',
      appName: 'withings',
      secretMatched: true,
      logId: 'log-1'
    })
  })

  it.each([
    ['wrong header', { headers: { 'x-webhook-secret': 'wrong-secret' } }, 'SECRET_MISMATCH'],
    ['wrong query', { query: { secret: 'wrong-secret' } }, 'SECRET_MISMATCH'],
    ['repeated query', { query: { secret: ['super-secret', 'x'] } }, 'SECRET_MISMATCH'],
    ['missing', {}, 'NO_SECRET_PROVIDED']
  ])(
    'answers 401 for a %s secret and records it once as FAILED',
    async (_case, sent, secretStatus) => {
      const handler = await getHandler()

      await expect(handler(buildEvent(sent) as any)).rejects.toMatchObject({ statusCode: 401 })

      // The exact row: neither the payload nor the sent secret is stored.
      expect(webhookLogCreate.mock.calls.map(([args]) => args.data)).toEqual([
        {
          provider: 'oauth-generic',
          eventType: 'oauth:withings:app-1',
          status: 'FAILED',
          error: 'Invalid or missing webhook secret',
          secretStatus
        }
      ])
      expect(webhookLogUpdate).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['no secret', {}, 'NO_SECRET_PROVIDED'],
    ['an unexpected secret', { headers: { 'x-webhook-secret': 'any' } }, 'SECRET_MISMATCH']
  ])('queues a request with %s when the app has none', async (_case, sent, secretStatus) => {
    oAuthAppFindUnique.mockResolvedValue({
      id: 'app-1',
      clientId: 'client-abc',
      name: 'withings',
      webhookSecret: null
    })
    const handler = await getHandler()

    await expect(handler(buildEvent(sent) as any)).resolves.toMatchObject({ status: 'success' })
    expect(webhookLogCreate).toHaveBeenCalledTimes(1)
    expect(webhookLogCreate.mock.calls[0]![0].data).toMatchObject({
      payload: { hello: 'world' },
      status: 'PENDING',
      secretStatus
    })
  })

  it('accepts the secret from the query string as well as the header', async () => {
    const handler = await getHandler()

    await handler(buildEvent({ query: { secret: 'super-secret' } }) as any)

    expect(webhookLogCreate.mock.calls[0]![0].data).toMatchObject({
      status: 'PENDING',
      secretStatus: 'SECRET_MATCHED'
    })
  })

  it('stores the names of headers and query parameters, but no values that may be secret (CW-567)', async () => {
    const handler = await getHandler()

    await handler(
      buildEvent({
        headers: { 'content-type': 'application/json', 'x-webhook-secret': 'super-secret' },
        query: { secret: 'super-secret', source: 'relay' }
      }) as any
    )

    expect(webhookLogCreate.mock.calls[0]![0].data).toMatchObject({
      payload: { hello: 'world' },
      headers: { 'content-type': 'application/json', 'x-webhook-secret': '[REDACTED]' },
      query: { secret: '[REDACTED]', source: '[REDACTED]' }
    })
  })

  it('still returns 200 with the captured payload envelope', async () => {
    const handler = await getHandler()

    const result = await handler(
      buildEvent({ headers: { 'x-webhook-secret': 'super-secret' } }) as any
    )

    expect(result).toMatchObject({ status: 'success', message: 'Data captured' })
    expect(typeof (result as any).receivedAt).toBe('string')
  })
})
