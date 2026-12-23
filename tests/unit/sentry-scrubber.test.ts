import { beforeEach, describe, expect, it, vi } from 'vitest'

const init = vi.hoisted(() => vi.fn())

vi.mock('#app/nuxt', async (original) => ({
  ...(await original<object>()),
  useRuntimeConfig: () => ({
    public: { sentryEnabled: true, sentryDsn: 'https://key@example.test/1' }
  })
}))
vi.mock('@sentry/nuxt', () => ({
  init,
  replayIntegration: vi.fn(),
  consoleLoggingIntegration: vi.fn()
}))

describe.each([
  ['client', () => import('../../sentry.client.config')],
  ['server', () => import('../../sentry.server.config')]
])('%s Sentry scrubber', (_name, load) => {
  beforeEach(() => {
    vi.resetModules()
    init.mockClear()
    vi.stubEnv('SENTRY_ENABLED', 'true')
    vi.stubEnv('SENTRY_DSN', 'https://key@example.test/1')
  })

  it('scrubs a payload that refers back to itself', async () => {
    await load()
    const { beforeBreadcrumb } = init.mock.calls[0]![0]
    const list: any[] = ['?code=abc']
    const data: any = { url: '?code=abc', list }
    data.self = data
    list.push(list, data)

    const result = beforeBreadcrumb({ data })

    expect(result.data.url).toBe('?code=[Filtered]')
    expect(result.data.self).toBe(result.data)
    expect(result.data.list[0]).toBe('?code=[Filtered]')
    expect(result.data.list[1]).toBe(result.data.list)
    expect(result.data.list[2]).toBe(result.data)
  })
})
