import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const globals: Record<string, any> = {
    defineEventHandler: (handler: unknown) => handler,
    defineRouteMeta: vi.fn(),
    readBody: async (event: any) => event.body,
    getRouterParam: () => 'app-1',
    createError: (error: any) => Object.assign(new Error(error.message), error)
  }
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
  return { globals, prisma: { oAuthApp: { findUnique: vi.fn(), updateMany: vi.fn() } } }
})

vi.mock('#imports', () => h.globals)
vi.mock('h3', async (importOriginal) => ({ ...(await importOriginal<any>()), ...h.globals }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: h.prisma }))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: async () => 'owner-1'
}))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: async () => null }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))

const visible = {
  id: 'app-1',
  name: 'My app',
  sourceName: 'Mine',
  description: 'About',
  homepageUrl: 'https://client.example',
  logoUrl: null,
  clientId: 'client-1',
  redirectUris: ['https://client.example/cb'],
  isTrusted: false,
  isOfficial: false,
  isPublic: false,
  isPublicClient: false,
  registrationType: 'manual',
  createdAt: new Date(0),
  updatedAt: new Date(0)
}
const row = {
  ...visible,
  ownerId: 'owner-1',
  owner: { id: 'owner-1', name: 'Owner', email: 'owner@example.com' },
  clientSecret: 'client-secret-hash',
  webhookSecret: 'wh_stored'
}

const routes = {
  GET: () => import('../../../../../server/api/developer/apps/[id].get'),
  PATCH: () => import('../../../../../server/api/developer/apps/[id].patch')
}
const call = async (load: () => Promise<any>) =>
  (await load()).default({ context: {}, body: { name: 'My app' } })

describe('developer app responses (CW-50)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.prisma.oAuthApp.findUnique.mockResolvedValue(row)
    h.prisma.oAuthApp.updateMany.mockResolvedValue({ count: 1 })
  })

  it.each(Object.entries(routes))(
    '%s returns the settings without secrets',
    async (_name, load) => {
      expect(await call(load)).toEqual({ ...visible, hasWebhookSecret: true })

      h.prisma.oAuthApp.findUnique.mockResolvedValue({ ...row, webhookSecret: null })
      expect(await call(load)).toEqual({ ...visible, hasWebhookSecret: false })
    }
  )

  it.each(Object.entries(routes))(
    '%s documents exactly the returned fields',
    async (_name, load) => {
      vi.resetModules()
      const response = await call(load)
      const { openAPI } = h.globals.defineRouteMeta.mock.calls.at(-1)![0]
      const { properties } = openAPI.responses[200].content['application/json'].schema
      expect(Object.keys(properties).sort()).toEqual(Object.keys(response).sort())
    }
  )

  it('does not touch the stored secret when settings are saved', async () => {
    await call(routes.PATCH)
    expect(h.prisma.oAuthApp.updateMany.mock.calls[0]![0].data.webhookSecret).toBeUndefined()
  })

  it('returns a new webhook secret once, when it is generated', async () => {
    const { webhookSecret } = await call(
      () => import('../../../../../server/api/developer/apps/[id]/webhook-secret.post')
    )
    expect(webhookSecret).toMatch(/^wh_/)
    expect(h.prisma.oAuthApp.updateMany.mock.calls[0]![0].data).toEqual({ webhookSecret })
  })
})
