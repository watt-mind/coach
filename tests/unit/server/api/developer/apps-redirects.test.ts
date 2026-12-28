import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const globals: Record<string, any> = {
    defineEventHandler: (handler: unknown) => handler,
    defineRouteMeta: () => {},
    readBody: async (event: any) => event.body,
    getRouterParam: () => 'app-1',
    setResponseStatus: () => {},
    createError: (error: any) => Object.assign(new Error(error.message), error)
  }
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
  return { globals, getApp: vi.fn(), createApp: vi.fn(), updateApp: vi.fn() }
})

vi.mock('#imports', () => h.globals)
vi.mock('h3', async (importOriginal) => ({ ...(await importOriginal<any>()), ...h.globals }))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: async () => 'owner-1'
}))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: async () => null }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { getApp: h.getApp, createApp: h.createApp, updateApp: h.updateApp }
}))

const post = async (redirectUris: string[]) =>
  ((await import('../../../../../server/api/developer/apps/index.post')) as any).default({
    context: {},
    body: { name: 'My app', redirectUris }
  })
const patch = async (body: Record<string, unknown>) =>
  ((await import('../../../../../server/api/developer/apps/[id].patch')) as any).default({
    context: {},
    body
  })

const refused = [
  'http://client.example/callback',
  'myapp://oauth/callback',
  'ftp://client.example/callback'
]
const accepted = ['https://client.example', 'http://localhost:3000/cb', 'http://127.0.0.1/cb']

describe('redirect URIs of developer apps (CW-979)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getApp.mockResolvedValue({
      id: 'app-1',
      ownerId: 'owner-1',
      isPublic: false,
      redirectUris: ['coachwatts://oauth/callback']
    })
    h.createApp.mockResolvedValue({ id: 'app-1', name: 'My app' })
    h.updateApp.mockResolvedValue({ id: 'app-1', name: 'My app' })
  })

  it.each(refused)('refuses %s on create and update', async (uri) => {
    await expect(post(['https://ok.example/cb', uri])).rejects.toMatchObject({ statusCode: 400 })
    await expect(patch({ redirectUris: [uri] })).rejects.toMatchObject({ statusCode: 400 })
    expect(h.createApp).not.toHaveBeenCalled()
    expect(h.updateApp).not.toHaveBeenCalled()
  })

  it('stores allowed URIs exactly as sent', async () => {
    await post(accepted)
    await patch({ redirectUris: accepted })
    expect(h.createApp.mock.calls[0]![1].redirectUris).toEqual(accepted)
    expect(h.updateApp.mock.calls[0]![2].redirectUris).toEqual(accepted)
  })

  it('keeps a URI the app already has', async () => {
    const redirectUris = ['coachwatts://oauth/callback', 'https://client.example/cb']
    await patch({ name: 'Renamed', redirectUris })
    expect(h.updateApp.mock.calls[0]![2].redirectUris).toEqual(redirectUris)
  })

  it('leaves the URIs alone when none are sent', async () => {
    await patch({ name: 'Renamed' })
    expect(h.updateApp.mock.calls[0]![2].redirectUris).toBeUndefined()
  })

  it('checks ownership before the URIs', async () => {
    h.getApp.mockResolvedValue({ id: 'app-1', ownerId: 'someone-else', redirectUris: [] })
    await expect(patch({ redirectUris: refused })).rejects.toMatchObject({ statusCode: 403 })
  })

  it('validates homepageUrl schemes on create and update while keeping unchanged stored values', async () => {
    const postWithHomepage = async (homepageUrl: string) =>
      ((await import('../../../../../server/api/developer/apps/index.post')) as any).default({
        context: {},
        body: { name: 'My app', homepageUrl, redirectUris: ['https://client.example/cb'] }
      })

    await expect(postWithHomepage('javascript:void(0)')).rejects.toMatchObject({ statusCode: 400 })
    await expect(postWithHomepage('ftp://client.example')).rejects.toMatchObject({
      statusCode: 400
    })

    await postWithHomepage('mailto:support@client.example')
    expect(h.createApp).toHaveBeenCalledWith(
      'owner-1',
      expect.objectContaining({ homepageUrl: 'mailto:support@client.example' })
    )

    h.getApp.mockResolvedValue({
      id: 'app-1',
      ownerId: 'owner-1',
      isPublic: false,
      homepageUrl: 'ftp://legacy.example',
      redirectUris: ['https://client.example/cb']
    })

    // Unchanged stored value does not block saving other fields
    await patch({ name: 'Renamed', homepageUrl: 'ftp://legacy.example' })
    expect(h.updateApp).toHaveBeenCalled()

    // New unsupported scheme is rejected
    await expect(patch({ homepageUrl: 'javascript:void(0)' })).rejects.toMatchObject({
      statusCode: 400
    })

    // Empty string clears homepageUrl to null instead of ignoring it
    h.updateApp.mockClear()
    await patch({ homepageUrl: '' })
    expect(h.updateApp).toHaveBeenCalledWith(
      'app-1',
      'owner-1',
      expect.objectContaining({ homepageUrl: null })
    )
  })

  it('returns 400 on schema validation failures for create and update', async () => {
    await expect(
      ((await import('../../../../../server/api/developer/apps/index.post')) as any).default({
        context: {},
        body: { name: 'ab', redirectUris: ['https://client.example/cb'] }
      })
    ).rejects.toMatchObject({ statusCode: 400 })

    await expect(patch({ name: 'ab' })).rejects.toMatchObject({ statusCode: 400 })
  })
})
