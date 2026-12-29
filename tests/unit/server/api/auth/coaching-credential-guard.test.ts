import { beforeEach, describe, expect, it, vi } from 'vitest'
import { impersonationCookies } from '../../../mocks/impersonation-cookies'
import { getServerSession as getBaseSession } from '#auth'

// The real session and auth-guard utilities run here, so the act-as header and
// cookie are resolved the same way as in production.
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))

const {
  userFindUnique,
  apiKeyCreate,
  apiKeyDelete,
  revokeAppAccess,
  shareTokenCreate,
  verificationTokenCreate,
  oAuthAppFindUnique,
  createAuthCode,
  checkRelationship,
  validateApiKey
} = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  apiKeyCreate: vi.fn(),
  apiKeyDelete: vi.fn(),
  revokeAppAccess: vi.fn(),
  shareTokenCreate: vi.fn(),
  verificationTokenCreate: vi.fn(),
  oAuthAppFindUnique: vi.fn(),
  createAuthCode: vi.fn(),
  checkRelationship: vi.fn(),
  validateApiKey: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: userFindUnique },
    apiKey: {
      create: apiKeyCreate,
      findFirst: async ({ where }: any) => ({ ...where, name: 'My key' }),
      delete: apiKeyDelete
    },
    shareToken: { create: shareTokenCreate },
    verificationToken: { create: verificationTokenCreate, deleteMany: vi.fn() },
    oAuthApp: { findUnique: oAuthAppFindUnique }
  }
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { checkRelationship }
}))
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { createAuthCode, revokeAppAccess, getAccessToken: vi.fn() }
}))
vi.mock('../../../../../server/utils/auth-api-key', () => ({ validateApiKey }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getQuery', (event: any) => event.query ?? {})
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('sendRedirect', (_event: any, location: string) => ({ location }))
vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://app.example.com' } }))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

const COACH = 'coach-1'
const ATHLETE = 'athlete-1'

const oauthParams = {
  response_type: 'code',
  client_id: 'client-1',
  redirect_uri: 'https://client.example.com/callback',
  scope: 'profile:read'
}

const routes = [
  {
    name: 'POST /api/settings/api-keys',
    load: () => import('../../../../../server/api/settings/api-keys/index.post'),
    request: { body: { name: 'My key' } },
    mintedFor: () => apiKeyCreate.mock.calls[0]?.[0].data.userId
  },
  {
    name: 'POST /api/auth/app-web-handoff',
    load: () => import('../../../../../server/api/auth/app-web-handoff.post'),
    request: { body: {} },
    mintedFor: () =>
      verificationTokenCreate.mock.calls[0]?.[0].data.identifier.replace('app-web-handoff:', '')
  },
  {
    name: 'GET /api/oauth/authorize',
    load: () => import('../../../../../server/api/oauth/authorize.get'),
    request: { query: oauthParams },
    mintedFor: () => createAuthCode.mock.calls[0]?.[0].userId
  },
  {
    name: 'POST /api/oauth/authorize',
    load: () => import('../../../../../server/api/oauth/authorize.post'),
    request: { body: { ...oauthParams, action: 'approve' } },
    mintedFor: () => createAuthCode.mock.calls[0]?.[0].userId
  },
  {
    name: 'POST /api/integrations/telegram/link',
    load: () => import('../../../../../server/api/integrations/telegram/link.post'),
    request: {},
    mintedFor: () => shareTokenCreate.mock.calls[0]?.[0].data.userId
  }
]

const buildEvent = (request: object, headers: Record<string, string> = {}) =>
  ({
    ...request,
    context: {},
    node: { req: { headers: { host: 'app.example.com', ...headers }, socket: {} }, res: {} }
  }) as any

const signInAs = (id: string, isAdmin = false) =>
  vi.mocked(getBaseSession).mockResolvedValue({
    user: { id, email: `${id}@example.com`, isAdmin }
  } as any)

const expectNothingMinted = () => {
  expect(apiKeyCreate).not.toHaveBeenCalled()
  expect(verificationTokenCreate).not.toHaveBeenCalled()
  expect(createAuthCode).not.toHaveBeenCalled()
  expect(shareTokenCreate).not.toHaveBeenCalled()
}

describe.each(routes)('credential guard for coaching sessions: $name', (route) => {
  const call = async (headers?: Record<string, string>) => {
    const handler = (await route.load()).default as any
    return handler(buildEvent(route.request, headers))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    signInAs(COACH)
    checkRelationship.mockImplementation(
      async (coachId: string, athleteId: string) => coachId === COACH && athleteId === ATHLETE
    )
    validateApiKey.mockResolvedValue(null)
    userFindUnique.mockImplementation(async ({ where }: any) => ({
      id: where.id,
      email: `${where.id}@example.com`,
      deactivatedAt: null
    }))
    apiKeyCreate.mockImplementation(async ({ data }: any) => ({ id: 'key-1', ...data }))
    createAuthCode.mockResolvedValue({ code: 'auth-code' })
    oAuthAppFindUnique.mockResolvedValue({
      id: 'app-1',
      clientId: 'client-1',
      redirectUris: [oauthParams.redirect_uri],
      isOfficial: true
    })
  })

  it.each([
    ['header', { 'x-act-as-user': ATHLETE }],
    ['cookie', { cookie: `coach_wattz_act_as_user=${ATHLETE}` }]
  ])('returns 403 and mints nothing when acting via %s', async (_name, headers) => {
    await expect(call(headers)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(/athlete/)
    })
    expectNothingMinted()
  })

  it.each([
    ['a coach', COACH],
    ['an athlete', ATHLETE]
  ])('still works for %s on their own account', async (_name, userId) => {
    signInAs(userId)
    await call()
    expect(route.mintedFor()).toBe(userId)
  })

  it('uses the own account when the act-as header has no active relationship', async () => {
    await call({ 'x-act-as-user': 'former-athlete' })
    expect(route.mintedFor()).toBe(COACH)
  })

  it('returns 403 and mints nothing during admin impersonation', async () => {
    signInAs('admin-1', true)
    await expect(call({ cookie: impersonationCookies(ATHLETE) })).rejects.toMatchObject({
      statusCode: 403
    })
    expectNothingMinted()
  })

  it('returns 401 without a session', async () => {
    if (route.name === 'GET /api/oauth/authorize') {
      vi.mocked(getBaseSession).mockResolvedValue(null as any)
      expect((await call()).location).toContain('/oauth/login?')
    } else {
      vi.mocked(getBaseSession).mockResolvedValue(null as any)
      await expect(call()).rejects.toMatchObject({ statusCode: 401 })
    }
    expectNothingMinted()
  })
})

describe.each([
  {
    name: 'DELETE /api/settings/api-keys/[id]',
    load: () => import('../../../../../server/api/settings/api-keys/[id].delete'),
    params: { id: 'key-1' },
    revoke: apiKeyDelete
  },
  {
    name: 'DELETE /api/oauth/consents/[appId]',
    load: () => import('../../../../../server/api/oauth/consents/[appId].delete'),
    params: { appId: 'app-1' },
    revoke: revokeAppAccess
  }
])('credential revocation in coaching sessions: $name', ({ load, params, revoke }) => {
  const call = async (headers?: Record<string, string>) =>
    ((await load()).default as any)(buildEvent({ params }, headers))

  beforeEach(() => {
    vi.clearAllMocks()
    signInAs(COACH)
    checkRelationship.mockResolvedValue(true)
    userFindUnique.mockImplementation(async ({ where }: any) => ({
      id: where.id,
      deactivatedAt: null
    }))
    revokeAppAccess.mockResolvedValue(true)
  })

  it('returns 403 and revokes nothing while acting as an athlete', async () => {
    await expect(call({ 'x-act-as-user': ATHLETE })).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(/athlete/)
    })
    expect(revoke).not.toHaveBeenCalled()
  })

  it('still works on the own account', async () => {
    await expect(call()).resolves.toEqual({ success: true })
    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('keeps the present behavior for admin impersonation', async () => {
    signInAs('admin-1', true)
    await expect(call({ cookie: impersonationCookies(ATHLETE) })).resolves.toEqual({
      success: true
    })
  })
})
