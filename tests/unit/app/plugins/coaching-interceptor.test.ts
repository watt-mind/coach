import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const coaching = vi.hoisted(() => ({ actingAsUserId: null as string | null }))

const network = vi.hoisted(() =>
  vi.fn(
    async (_url: any, _init?: any) =>
      new Response('{}', { headers: { 'content-type': 'application/json' } })
  )
)

vi.mock('../../../../app/stores/coaching', () => ({ useCoachingStore: () => coaching }))
// App code's `$fetch` resolves to this module under vitest; the plugin needs a real instance
vi.mock('../../mocks/fetch', async () => {
  const { createFetch } = await import('ofetch')
  return { $fetch: createFetch({ fetch: (...args: any[]) => (network as any)(...args) }) }
})

describe('coaching interceptor plugin (CW-1245)', () => {
  beforeEach(async () => {
    network.mockClear()
    // The plugin replaces the global, so restore it afterwards
    vi.stubGlobal('$fetch', globalThis.$fetch)
    const { default: plugin } = await import('../../../../app/plugins/coaching-interceptor')
    await (plugin as any)({})
  })

  afterEach(() => vi.unstubAllGlobals())

  const send = async () => {
    await (globalThis.$fetch as any)('http://localhost/api/x', {
      headers: { authorization: 'Bearer token', 'x-custom': '1' }
    })
    return new Headers(network.mock.calls[0]![1].headers)
  }

  it("keeps the request's headers when acting as an athlete", async () => {
    coaching.actingAsUserId = 'athlete-1'

    const headers = await send()

    expect(headers.get('x-act-as-user')).toBe('athlete-1')
    expect(headers.get('authorization')).toBe('Bearer token')
    expect(headers.get('x-custom')).toBe('1')
  })

  it('adds nothing when not acting as anyone', async () => {
    coaching.actingAsUserId = null

    const headers = await send()

    expect(headers.has('x-act-as-user')).toBe(false)
    expect(headers.get('authorization')).toBe('Bearer token')
  })
})
