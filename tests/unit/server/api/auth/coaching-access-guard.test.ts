import { beforeEach, describe, expect, it, vi } from 'vitest'
import { impersonationCookies } from '../../../mocks/impersonation-cookies'
import { getServerSession as getBaseSession } from '#auth'

// The real session and auth-guard utilities run here, so the act-as header and
// cookie are resolved the same way as in production.
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))

const { userFindUnique, checkRelationship, reached } = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  checkRelationship: vi.fn(),
  reached: vi.fn()
}))

// Any data access past the guard ends the request with this marker.
const stop = () => {
  reached()
  throw new Error('reached')
}

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: userFindUnique },
    teamInvite: { findUnique: () => stop() },
    mobilePushDevice: { upsert: () => stop(), deleteMany: () => stop() }
  }
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    checkRelationship,
    createInvite: () => stop(),
    getActiveInvite: () => stop(),
    approveCoachingRequest: () => stop(),
    connectAthleteWithCode: () => stop(),
    setRelationshipStatus: () => stop(),
    createAthleteInviteForCoach: () => stop(),
    getPendingAthleteInvitesForCoach: () => stop()
  }
}))
vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: {
    acceptInvite: () => stop(),
    checkTeamAccess: () => stop(),
    addAthleteToTeamByCoach: () => stop()
  }
}))
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: {
    createApp: () => stop(),
    deleteApp: () => stop(),
    getApp: () => stop(),
    regenerateSecret: () => stop(),
    regenerateWebhookSecret: () => stop(),
    getAccessToken: vi.fn()
  }
}))
vi.mock('../../../../../server/utils/auth-api-key', () => ({ validateApiKey: vi.fn() }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../../server/utils/invite-redemption-rate-limit', () => ({
  enforceInviteRedemptionRateLimit: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('readValidatedBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
const { coachingRepository } =
  await import('../../../../../server/utils/repositories/coachingRepository')
vi.stubGlobal('coachingRepository', coachingRepository)

const COACH = 'coach-1'
const ATHLETE = 'athlete-1'
const api = '../../../../../server/api'

const routes = [
  ['POST /api/coaching/invite', () => import(`${api}/coaching/invite.post`), {}],
  ['GET /api/coaching/invite', () => import(`${api}/coaching/invite.get`), {}],
  [
    'POST /api/join/[code]',
    () => import(`${api}/join/[code].post`),
    { params: { code: 'ABCDEFGH' } }
  ],
  [
    'POST /api/coaching/teams/accept',
    () => import(`${api}/coaching/teams/accept.post`),
    { body: { code: 'ABCDEFGH' } }
  ],
  [
    'POST /api/developer/apps',
    () => import(`${api}/developer/apps/index.post`),
    { body: { name: 'My app', redirectUris: ['https://client.example.com/cb'] } }
  ],
  [
    'POST /api/developer/apps/[id]/secret',
    () => import(`${api}/developer/apps/[id]/secret.post`),
    { params: { id: 'app-1' } }
  ],
  [
    'POST /api/developer/apps/[id]/webhook-secret',
    () => import(`${api}/developer/apps/[id]/webhook-secret.post`),
    { params: { id: 'app-1' } }
  ],
  [
    'PATCH /api/developer/apps/[id]',
    () => import(`${api}/developer/apps/[id].patch`),
    { params: { id: 'app-1' }, body: {} }
  ],
  [
    'POST /api/mobile/devices',
    () => import(`${api}/mobile/devices.post`),
    { body: { token: 'ExponentPushToken[x]', platform: 'ios' } }
  ],
  [
    'GET /api/coaching/teams/[id]/invites',
    () => import(`${api}/coaching/teams/[id]/invites.get`),
    { params: { id: 'team-1' } }
  ],
  [
    'POST /api/coaching/teams/[id]/invites',
    () => import(`${api}/coaching/teams/[id]/invites.post`),
    { params: { id: 'team-1' }, body: { role: 'ATHLETE' } }
  ],
  [
    'POST /api/coaching/teams/[id]/join-by-code',
    () => import(`${api}/coaching/teams/[id]/join-by-code.post`),
    { params: { id: 'team-1' }, body: { code: 'ABCDEFGH' } }
  ],
  [
    'POST /api/coaching/teams/[id]/members/add',
    () => import(`${api}/coaching/teams/[id]/members/add.post`),
    { params: { id: 'team-1' }, body: { athleteId: '00000000-0000-4000-8000-000000000001' } }
  ],
  [
    'PATCH /api/coaching/teams/[id]/members/[userId]',
    () => import(`${api}/coaching/teams/[id]/members/[userId].patch`),
    { params: { id: 'team-1', userId: 'user-2' }, body: { role: 'COACH' } }
  ],
  [
    'POST /api/coaching/athletes/requests/[requestId]/approve',
    () => import(`${api}/coaching/athletes/requests/[requestId]/approve.post`),
    { params: { requestId: 'request-1' } }
  ],
  [
    'POST /api/coaching/athletes/connect',
    () => import(`${api}/coaching/athletes/connect.post`),
    { body: { code: 'ABCDEFGH' } }
  ],
  [
    'PATCH /api/coaching/coaches/[id]/status',
    () => import(`${api}/coaching/coaches/[id]/status.patch`),
    { params: { id: 'coach-2' }, body: { status: 'ACTIVE' } }
  ],
  [
    'PATCH /api/coaching/athletes/[id]/status',
    () => import(`${api}/coaching/athletes/[id]/status.patch`),
    { params: { id: 'athlete-2' }, body: { status: 'ACTIVE' } }
  ],
  ['GET /api/coaching/athletes/invites', () => import(`${api}/coaching/athletes/invites.get`), {}],
  [
    'POST /api/coaching/athletes/invites',
    () => import(`${api}/coaching/athletes/invites.post`),
    { body: {} }
  ],
  [
    'POST /api/developer/apps/[id]/logo',
    () => import(`${api}/developer/apps/[id]/logo.post`),
    { params: { id: 'app-1' } }
  ],
  [
    'DELETE /api/developer/apps/[id]',
    () => import(`${api}/developer/apps/[id].delete`),
    { params: { id: 'app-1' } }
  ],
  [
    'DELETE /api/mobile/devices',
    () => import(`${api}/mobile/devices.delete`),
    { body: { token: 'ExponentPushToken[x]' } }
  ]
] as const

/** Invites, connections and secrets outlive the hour of an impersonation. */
const lastingAccess = new Set<string>([
  'POST /api/coaching/invite',
  'POST /api/join/[code]',
  'POST /api/coaching/teams/accept',
  'POST /api/developer/apps/[id]/secret',
  'POST /api/developer/apps/[id]/webhook-secret',
  'POST /api/coaching/teams/[id]/invites',
  'POST /api/coaching/teams/[id]/join-by-code',
  'POST /api/coaching/athletes/requests/[requestId]/approve',
  'POST /api/coaching/athletes/connect',
  'POST /api/coaching/athletes/invites'
])

const signInAs = (id: string, isAdmin = false) =>
  vi.mocked(getBaseSession).mockResolvedValue({
    user: { id, email: `${id}@example.com`, isAdmin }
  } as any)

describe.each(routes)('access guard for coaching sessions: %s', (name, load, request) => {
  const call = async (headers: Record<string, string> = {}) => {
    const handler = ((await load()) as any).default
    return handler({
      ...request,
      context: {},
      node: { req: { headers, socket: {} }, res: {} }
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    signInAs(COACH)
    checkRelationship.mockImplementation(
      async (coachId: string, athleteId: string) => coachId === COACH && athleteId === ATHLETE
    )
    userFindUnique.mockImplementation(async ({ where }: any) => ({
      id: where.id,
      deactivatedAt: null
    }))
  })

  it.each([
    ['header', { 'x-act-as-user': ATHLETE }],
    ['cookie', { cookie: `coach_wattz_act_as_user=${ATHLETE}` }]
  ])('returns 403 before any access when acting via %s', async (_via, headers) => {
    await expect(call(headers)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(/athlete/)
    })
    expect(reached).not.toHaveBeenCalled()
  })

  it('lets the own account through', async () => {
    await call().catch(() => {})
    expect(reached).toHaveBeenCalled()
  })

  it('lets admin impersonation through, unless it leaves lasting access behind', async () => {
    signInAs('admin-1', true)
    const request = call({ cookie: impersonationCookies(ATHLETE) })
    if (lastingAccess.has(name)) {
      await expect(request).rejects.toMatchObject({ statusCode: 403 })
      expect(reached).not.toHaveBeenCalled()
    } else {
      await request.catch(() => {})
      expect(reached).toHaveBeenCalled()
    }
  })
})
