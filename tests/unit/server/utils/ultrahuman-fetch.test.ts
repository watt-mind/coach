import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchUltrahumanDaily, fetchUltrahumanProfile } from '../../../../server/utils/ultrahuman'
import { IntegrationProviderError } from '../../../../server/utils/integration-errors'

const integration = {
  id: 'integration-1',
  accessToken: 'token',
  expiresAt: new Date('2100-01-01')
} as any

const respondWith = (status: number) =>
  vi.stubGlobal('fetch', async () => new Response('down', { status }))

describe('Ultrahuman data fetch failures', () => {
  beforeEach(() => {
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
