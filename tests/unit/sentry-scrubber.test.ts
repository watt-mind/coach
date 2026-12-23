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

class FakeNode {
  vnode = { url: '?code=abc' }
}
vi.stubGlobal('window', { name: 'window' })
vi.stubGlobal('Node', FakeNode)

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

  it('leaves the logged objects as they are', async () => {
    await load()
    const { beforeBreadcrumb } = init.mock.calls[0]![0]
    const logged = Object.freeze({ code: 'abc', nested: { url: '/cb?code=abc' }, at: new Date(0) })
    const error = Object.assign(new Error('failed at /cb?code=abc'), { state: 'xyz' })

    const result = beforeBreadcrumb({ data: { arguments: [logged, error] } })

    expect(logged).toEqual({ code: 'abc', nested: { url: '/cb?code=abc' }, at: new Date(0) })
    expect(error).toMatchObject({ message: 'failed at /cb?code=abc', state: 'xyz' })
    expect(result.data.arguments).toEqual([
      { code: '[Filtered]', nested: { url: '/cb?code=[Filtered]' }, at: new Date(0) },
      expect.objectContaining({
        name: 'Error',
        message: 'failed at /cb?code=[Filtered]',
        state: '[Filtered]'
      })
    ])
  })

  it('stops at a fixed depth in a very long chain', async () => {
    await load()
    const { beforeBreadcrumb } = init.mock.calls[0]![0]
    let chain: any = { code: 'abc' }
    for (let i = 0; i < 50_000; i++) chain = { url: '?code=abc', next: chain }

    const result = beforeBreadcrumb({ data: chain })

    expect(result.data.next.next.url).toBe('?code=[Filtered]')
    expect(JSON.stringify(result)).toContain('"next":"[Object]"')
    expect(JSON.stringify(result)).not.toContain('abc')
  })

  it("keeps the SDK's own processing data usable", async () => {
    await load()
    const { beforeSendTransaction } = init.mock.calls[0]![0]
    const sdkProcessingMetadata = { capturedSpanScope: new Map() }

    const result = beforeSendTransaction({ transaction: '/cb?code=abc', sdkProcessingMetadata })

    expect(result.transaction).toBe('/cb?code=[Filtered]')
    expect(result.sdkProcessingMetadata).toBe(sdkProcessingMetadata)
  })
})

it('passes browser objects on to Sentry uncopied', async () => {
  vi.resetModules()
  init.mockClear()
  await import('../../sentry.client.config')
  const args = [window, new FakeNode(), new Event('click')]

  const result = init.mock.calls[0]![0].beforeBreadcrumb({ data: { arguments: args } })

  args.forEach((arg, index) => expect(result.data.arguments[index]).toBe(arg))
})
