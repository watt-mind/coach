import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readRawBody', async (event: any) => event.rawBody)
vi.stubGlobal('getRequestHeaders', (event: any) => event.headers)
vi.stubGlobal('setResponseStatus', vi.fn())
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))

const create = vi.hoisted(() => vi.fn())
vi.mock('../../../../../../server/utils/db', () => ({ prisma: { webhookLog: { create } } }))

const RAW = '[{"collectionType":"sleep","date":"2026-03-01","ownerId":"ABC"}]'
const sign = (key: string, raw = RAW) => createHmac('sha1', key).update(raw).digest('base64')

describe('POST /api/integrations/fitbit/webhook (CW-693)', () => {
  const deliver = async (signature?: string) => {
    const { default: handler } =
      await import('../../../../../../server/api/integrations/fitbit/webhook.post')
    const headers = signature ? { 'x-fitbit-signature': signature } : {}
    return (handler as any)({ rawBody: RAW, headers })
  }
  const statuses = () => create.mock.calls.map(([args]) => args.data.status)

  beforeEach(() => {
    vi.stubEnv('FITBIT_CLIENT_SECRET', 'client-secret')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    create.mockReset().mockResolvedValue({ id: 'log-1' })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('stores a delivery signed with the client secret and an ampersand', async () => {
    await expect(deliver(sign('client-secret&'))).resolves.toBeUndefined()
    expect(statuses()).toEqual(['PENDING'])
  })

  it.each([
    ['missing', undefined],
    ['short', 'abc'],
    ['made with the client secret alone', sign('client-secret')],
    ['made for another body', sign('client-secret&', '[]')]
  ])('answers 404 when the signature is %s', async (_case, signature) => {
    await expect(deliver(signature)).rejects.toMatchObject({ statusCode: 404 })
    expect(statuses()).toEqual(['FAILED'])
  })
})
