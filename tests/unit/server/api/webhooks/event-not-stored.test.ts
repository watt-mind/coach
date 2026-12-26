import { createHmac } from 'node:crypto'
import { Webhook } from 'svix'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { add, logWebhookRequest } = vi.hoisted(() => ({
  add: vi.fn(),
  logWebhookRequest: vi.fn()
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => JSON.parse(event.raw))
vi.stubGlobal('readRawBody', async (event: any) => event.raw)
vi.stubGlobal('getMethod', () => 'POST')
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('getRouterParam', () => 'client-1')
vi.stubGlobal('getRequestHeaders', (event: any) => event.headers)
vi.stubGlobal('setResponseStatus', vi.fn())
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ resendWebhookSecret: 'whsec_c2VjcmV0' })
}))
vi.mock('../../../../../server/utils/webhook-logger', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  logWebhookRequest
}))
vi.mock('../../../../../server/utils/queue', () => ({
  webhookQueue: { add },
  mainTaskQueue: { add: vi.fn(async () => ({ id: 'job-1' })) }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { oAuthApp: { findUnique: async () => ({ id: 'app-1', name: 'App' }) } }
}))

const hmac = (algorithm: string, data: string, encoding: 'hex' | 'base64', key = 'secret') =>
  createHmac(algorithm, key).update(data).digest(encoding)

const endpoints: Record<string, [() => Promise<any>, unknown, (raw: string) => object]> = {
  Strava: [
    () => import('../../../../../server/api/integrations/strava/webhook'),
    { object_type: 'activity', aspect_type: 'delete' },
    () => ({})
  ],
  'Intervals.icu': [
    () => import('../../../../../server/api/integrations/intervals/webhook.post'),
    { secret: 'secret', events: [] },
    () => ({})
  ],
  'Intervals.icu without a queue': [
    () => import('../../../../../server/api/integrations/intervals/webhook-async.post'),
    { secret: 'secret', events: [] },
    () => ({})
  ],
  Oura: [
    () => import('../../../../../server/api/integrations/oura/webhook.post'),
    { event_type: 'update' },
    (raw) => ({ 'x-oura-timestamp': '1', 'x-oura-signature': hmac('sha256', `1${raw}`, 'hex') })
  ],
  Fitbit: [
    () => import('../../../../../server/api/integrations/fitbit/webhook.post'),
    [{ collectionType: 'sleep' }],
    (raw) => ({ 'x-fitbit-signature': hmac('sha1', raw, 'base64', 'secret&') })
  ],
  Polar: [
    () => import('../../../../../server/api/integrations/polar/webhook.post'),
    { event: 'EXERCISE' },
    (raw) => ({ 'polar-webhook-signature': hmac('sha256', raw, 'hex') })
  ],
  Resend: [
    () => import('../../../../../server/api/webhooks/resend.post'),
    { type: 'email.complained' },
    (raw) => {
      // One time for both, or a second that ends in between makes the signature wrong
      const sentAt = new Date()
      return {
        'svix-id': 'msg_1',
        'svix-timestamp': String(Math.floor(sentAt.getTime() / 1000)),
        'svix-signature': new Webhook('whsec_c2VjcmV0').sign('msg_1', sentAt, raw)
      }
    }
  ],
  'a connected app': [
    () => import('../../../../../server/api/webhooks/oauth/[clientId].post'),
    { hello: 'world' },
    () => ({})
  ]
}

describe('an event that could not be stored (CW-1222)', () => {
  beforeEach(() => {
    for (const name of ['INTERVALS_WEBHOOK_SECRET', 'OURA_CLIENT_SECRET', 'FITBIT_CLIENT_SECRET']) {
      vi.stubEnv(name, 'secret')
    }
    vi.stubEnv('POLAR_WEBHOOK_SECRET', 'secret')
    vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    add.mockRejectedValue(new Error('redis down'))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each(Object.entries(endpoints))(
    'is not acknowledged to %s',
    async (_name, [load, body, sign]) => {
      const raw = JSON.stringify(body)
      const headers = sign(raw)
      const deliver = async () =>
        (await load()).default({ raw, headers, node: { req: { headers } } })

      logWebhookRequest.mockResolvedValue(null)
      await expect(deliver()).rejects.toMatchObject({ statusCode: 503 })

      logWebhookRequest.mockResolvedValue({ id: 'log-1' })
      await expect(deliver()).resolves.not.toThrow()
    }
  )
})

describe('a delivery from Intervals.icu (CW-1222)', () => {
  beforeEach(() => {
    vi.stubEnv('INTERVALS_WEBHOOK_SECRET', 'secret')
    add.mockReset()
    logWebhookRequest.mockReset().mockResolvedValue({ id: 'log-1' })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  const events = [{ athlete_id: 'i1', type: 'ACTIVITY_UPLOADED' }]
  const event = { raw: JSON.stringify({ secret: 'secret', events }), headers: {} }
  const deliver = async (name: string) => (await endpoints[name]![0]()).default(event)

  it('is stored with its events only', async () => {
    await deliver('Intervals.icu')
    expect(logWebhookRequest.mock.calls[0]![0].payload).toStrictEqual({ events })
  })

  it('is queued, or else stored, with its events only', async () => {
    await deliver('Intervals.icu without a queue')
    expect(add.mock.calls[0]![1].payload).toStrictEqual({ events })

    vi.spyOn(console, 'error').mockImplementation(() => {})
    add.mockRejectedValue(new Error('redis down'))
    await deliver('Intervals.icu without a queue')
    expect(logWebhookRequest.mock.calls[0]![0].payload).toStrictEqual({ events })
  })
})
