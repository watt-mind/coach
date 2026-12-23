import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
const readBody = vi.fn()
vi.stubGlobal('readBody', readBody)

vi.mock('h3', () => ({
  getHeader: (event: any, name: string) => event.headers?.[name.toLowerCase()],
  getCookie: () => undefined,
  createError: (err: any) => Object.assign(new Error(err.message), { statusCode: err.statusCode })
}))
const getAccessToken = vi.fn()
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { getAccessToken }
}))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: async () => null }))
vi.mock('../../../../../server/utils/auth-api-key', () => ({ validateApiKey: async () => null }))
vi.mock('../../../../../server/utils/deferred-provider-ingest', () => ({
  triggerDeferredProviderIngests: vi.fn()
}))
vi.mock('../../../../../server/utils/onboarding-status', () => ({
  resolveOnboardingStatus: async () => ({ mobileActivationStep: 'consent' })
}))
const logAudit = vi.fn()
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: logAudit }
}))
const createAppWebHandoff = vi.fn(async () => ({ code: 'code', expiresIn: 60 }))
vi.mock('../../../../../server/utils/app-web-handoff', () => ({
  createAppWebHandoff,
  sanitizeReturnTo: () => '/',
  siteOriginForEvent: () => 'https://app.example.com'
}))
const updateUser = vi.fn(async () => ({ id: 'user-1' }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: async () => ({ uiLanguage: 'en', language: 'English' }),
      update: updateUser
    },
    oAuthToken: { update: async () => ({}) },
    auditLog: { findFirst: async () => null }
  }
}))

/** Some of the scopes that the mobile app asks for (watts-mobile src/auth/scopes.ts). */
const MOBILE_SCOPES = [
  'profile:read',
  'profile:write',
  'workout:read',
  'workout:write',
  'offline_access'
]

const load = {
  status: () => import('../../../../../server/api/user/onboarding-status.get'),
  consent: () => import('../../../../../server/api/user/consent.post'),
  complete: () => import('../../../../../server/api/user/onboarding/complete.post'),
  handoff: () => import('../../../../../server/api/auth/app-web-handoff.post')
}

async function call(
  route: keyof typeof load,
  app: { isOfficial: boolean },
  scopes = MOBILE_SCOPES
) {
  getAccessToken.mockResolvedValue({ id: 't', user: { id: 'user-1' }, scopes, app })
  const { default: handler } = await load[route]()
  return (handler as any)({
    headers: { authorization: 'Bearer token' },
    node: { req: { socket: {} } },
    context: {}
  })
}

describe('sign-up in the mobile app with its bearer token (CW-778)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readBody.mockResolvedValue({
      termsVersion: '1.0',
      privacyPolicyVersion: '1.0',
      healthConsentAccepted: true
    })
  })

  it('serves every step to the official app', async () => {
    const official = { isOfficial: true }
    await expect(call('status', official)).resolves.toMatchObject({
      mobileActivationStep: 'consent'
    })
    await expect(call('consent', official)).resolves.toMatchObject({ success: true })
    await expect(call('complete', official)).resolves.toEqual({ success: true })
    await expect(call('handoff', official)).resolves.toMatchObject({ expiresIn: 60 })
  })

  it('refuses a third-party app on every step', async () => {
    for (const route of ['status', 'consent', 'complete', 'handoff'] as const) {
      await expect(call(route, { isOfficial: false })).rejects.toMatchObject({ statusCode: 403 })
    }
    expect(updateUser).not.toHaveBeenCalled()
    expect(logAudit).not.toHaveBeenCalled()
    expect(createAppWebHandoff).not.toHaveBeenCalled()
  })
  it('needs profile:write for every step that changes something', async () => {
    for (const route of ['consent', 'complete', 'handoff'] as const) {
      await expect(call(route, { isOfficial: true }, ['profile:read'])).rejects.toMatchObject({
        statusCode: 403
      })
    }
  })
})
