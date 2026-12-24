import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readRawBody', async (event: any) => event.rawBody)
vi.stubGlobal('readBody', async (event: any) => JSON.parse(event.rawBody))
vi.stubGlobal('getRequestHeaders', (event: any) => event.headers)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))

const create = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/db', () => ({ prisma: { webhookLog: { create } } }))

const SECRET = 'test-client-secret'
const TIMESTAMP = '1700000000000'
// The spacing matters: the signature covers the raw text, not the parsed value.
const RAW = '{ "user_id": 1,  "type": "workout.updated" }'

const sign = (raw: string, secret = SECRET) =>
  createHmac('sha256', secret)
    .update(TIMESTAMP + raw)
    .digest('base64')

const request = (rawBody: string | undefined, signature?: string) =>
  ({
    rawBody,
    headers: {
      'x-whoop-signature-timestamp': TIMESTAMP,
      ...(signature ? { 'x-whoop-signature': signature } : {})
    }
  }) as any

const stored = () => create.mock.calls.map(([args]) => args.data)

describe.each([
  ['webhook', () => import('../../../../../server/api/integrations/whoop/webhook.post')],
  ['webhook-async', () => import('../../../../../server/api/integrations/whoop/webhook-async.post')]
])('POST /api/integrations/whoop/%s', (_name, load) => {
  let handler: (event: any) => Promise<unknown>

  beforeEach(async () => {
    vi.stubEnv('WHOOP_CLIENT_SECRET', SECRET)
    for (const level of ['warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation(() => {})
    }
    create.mockReset().mockResolvedValue({ id: 'log-1' })
    handler = (await load()).default as any
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('stores a correctly signed event once as PENDING', async () => {
    await expect(handler(request(RAW, sign(RAW)))).resolves.toBe('OK')
    expect(stored()).toEqual([
      expect.objectContaining({
        provider: 'whoop',
        eventType: 'workout.updated',
        payload: JSON.parse(RAW),
        status: 'PENDING'
      })
    ])
  })

  it('stores a delivery with an old timestamp, which can be a retry, and logs its age', async () => {
    await expect(handler(request(RAW, sign(RAW)))).resolves.toBe('OK')
    expect(stored().map((row) => row.status)).toEqual(['PENDING'])
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('unusual timestamp'),
      expect.objectContaining({ timestamp: TIMESTAMP })
    )
  })

  it.each([
    ['missing', undefined],
    ['wrong', sign(RAW, 'another-secret')],
    ['short', 'abc'],
    ['re-serialized body', sign(JSON.stringify(JSON.parse(RAW)))]
  ])('answers 401 for a %s signature and queues nothing', async (_case, signature) => {
    await expect(handler(request(RAW, signature))).rejects.toMatchObject({ statusCode: 401 })
    expect(stored().map((row) => row.status)).toEqual(['FAILED'])
  })

  it('answers 500 without a configured client secret', async () => {
    vi.stubEnv('WHOOP_CLIENT_SECRET', '')
    await expect(handler(request(RAW, sign(RAW)))).rejects.toMatchObject({ statusCode: 500 })
    expect(create).not.toHaveBeenCalled()
  })

  it('answers 400 for a signed body that is not JSON', async () => {
    await expect(handler(request('not json', sign('not json')))).rejects.toMatchObject({
      statusCode: 400
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('answers 500 when the event cannot be stored, so WHOOP retries', async () => {
    create.mockRejectedValue(new Error('database unavailable'))
    await expect(handler(request(RAW, sign(RAW)))).rejects.toMatchObject({ statusCode: 500 })
  })
})
