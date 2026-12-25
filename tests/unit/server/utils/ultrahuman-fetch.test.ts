import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchUltrahumanDaily, fetchUltrahumanProfile } from '../../../../server/utils/ultrahuman'
import { IntegrationProviderError } from '../../../../server/utils/integration-errors'

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique },
    $transaction: (run: (tx: unknown) => unknown) =>
      run({ $queryRaw: vi.fn(), integration: { findUnique, update: vi.fn() } })
  }
}))

const integration = {
  id: 'integration-1',
  accessToken: 'token',
  expiresAt: new Date('2100-01-01')
} as any

const respondWith = (status: number) =>
  vi.stubGlobal('fetch', async () => new Response('down', { status }))

describe('Ultrahuman data fetch failures', () => {
  beforeEach(() => {
    findUnique.mockResolvedValue(integration)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['daily', () => fetchUltrahumanDaily(integration, new Date('2026-12-19'))],
    ['profile', () => fetchUltrahumanProfile(integration)]
  ])('reports a 503 from the %s fetch as a provider outage', async (_name, run) => {
    respondWith(503)

    const error = await run().catch((e) => e)

    expect(error).toBeInstanceOf(IntegrationProviderError)
    expect(error).toMatchObject({
      provider: 'ultrahuman',
      integrationId: 'integration-1',
      statusCode: 503
    })
  })

  it('keeps other statuses as before', async () => {
    respondWith(404)
    await expect(fetchUltrahumanDaily(integration, new Date('2026-12-19'))).resolves.toBeNull()

    respondWith(429)
    const error = await fetchUltrahumanProfile(integration).catch((e) => e)
    expect(error).not.toBeInstanceOf(IntegrationProviderError)
  })
})

describe('Ultrahuman token refresh failures', () => {
  const expired = {
    ...integration,
    refreshToken: 'refresh',
    expiresAt: new Date('2000-01-01')
  }
  beforeEach(() => {
    findUnique.mockResolvedValue(expired)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('ULTRAHUMAN_CLIENT_ID', 'id')
    vi.stubEnv('ULTRAHUMAN_CLIENT_SECRET', 'secret')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each([
    [
      'a network failure',
      async () => {
        throw new TypeError('fetch failed')
      }
    ],
    [
      'a 503 whose body cannot be read',
      async () => ({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        text: async () => {
          throw new TypeError('terminated')
        }
      })
    ]
  ])('reports %s as a provider outage', async (_name, fetchImpl) => {
    vi.stubGlobal('fetch', fetchImpl)

    const error = await fetchUltrahumanProfile(expired).catch((e) => e)

    expect(error).toBeInstanceOf(IntegrationProviderError)
    expect(error).toMatchObject({ provider: 'ultrahuman', integrationId: 'integration-1' })
  })
})
