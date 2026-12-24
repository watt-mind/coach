import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession as getBaseSession } from '#auth'

// The real auth guard runs here; only its data sources are doubles.
const { getAccessToken, revokeAppAccess, validateApiKey, consents, planned, count } = vi.hoisted(
  () => ({
    getAccessToken: vi.fn(),
    revokeAppAccess: vi.fn(),
    validateApiKey: vi.fn(),
    consents: vi.fn(),
    planned: vi.fn(),
    count: vi.fn()
  })
)

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: async ({ where }: any) => ({ id: where.id, deactivatedAt: null }) },
    oAuthToken: { update: vi.fn().mockResolvedValue({}) },
    oAuthConsent: { findMany: consents }
  }
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    checkRelationship: async (_coachId: string, athleteId: string) => athleteId === 'athlete'
  }
}))
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { getAccessToken, revokeAppAccess }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list: planned }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { count }
}))
vi.mock('../../../../../server/utils/auth-api-key', () => ({ validateApiKey }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))

const query = { start: '2026-01-01', end: '2026-01-07' }
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getQuery: () => query
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getRouterParam', () => 'app-1')
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

const routes = [
  {
    name: 'GET /api/oauth/consents',
    actingAs: true,
    load: () => import('../../../../../server/api/oauth/consents.get'),
    readFor: () => consents.mock.calls[0]?.[0].where.userId,
    scope: null
  },
  {
    name: 'DELETE /api/oauth/consents/:appId',
    actingAs: false,
    load: () => import('../../../../../server/api/oauth/consents/[appId].delete'),
    readFor: () => revokeAppAccess.mock.calls[0]?.[0],
    scope: null
  },
  {
    name: 'GET /api/workouts/planned/range',
    actingAs: true,
    load: () => import('../../../../../server/api/workouts/planned/range.get'),
    readFor: () => planned.mock.calls[0]?.[0],
    scope: 'workout:read'
  },
  {
    name: 'GET /api/workouts/count',
    actingAs: true,
    load: () => import('../../../../../server/api/workouts/count.get'),
    readFor: () => count.mock.calls[0]?.[0],
    scope: 'workout:read'
  }
]

describe.each(routes)('who may call $name', (route) => {
  const call = async (headers: Record<string, string> = {}) => {
    const { default: handler } = await route.load()
    return handler({
      context: {},
      node: { req: { headers, socket: {} }, res: {} }
    } as any)
  }
  const useToken = (scopes: string[]) =>
    getAccessToken.mockResolvedValue({
      id: 'token-1',
      scopes,
      appId: 'app-1',
      app: { isOfficial: true },
      user: { id: 'token-user' }
    })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getBaseSession).mockResolvedValue(null as any)
    validateApiKey.mockResolvedValue(null)
    getAccessToken.mockResolvedValue(null)
    revokeAppAccess.mockResolvedValue(true)
    consents.mockResolvedValue([])
    planned.mockResolvedValue([])
    count.mockResolvedValue(0)
  })

  it('rejects an app token without the needed scope', async () => {
    useToken(['profile:read'])
    await expect(call({ authorization: 'Bearer t' })).rejects.toMatchObject({ statusCode: 403 })
    expect(route.readFor()).toBeUndefined()
  })

  it(`${route.scope ? 'accepts' : 'rejects'} an app token with workout access`, async () => {
    useToken(['workout:read'])
    if (route.scope) {
      await call({ authorization: 'Bearer t' })
      expect(route.readFor()).toBe('token-user')
    } else {
      await expect(call({ authorization: 'Bearer t' })).rejects.toMatchObject({ statusCode: 403 })
      expect(route.readFor()).toBeUndefined()
    }
  })

  it('accepts an API key', async () => {
    validateApiKey.mockResolvedValue({ id: 'key-user' })
    await call()
    expect(route.readFor()).toBe('key-user')
  })

  it(`accepts a session${route.actingAs ? ', also' : ', but not'} while acting as an athlete`, async () => {
    vi.mocked(getBaseSession).mockResolvedValue({ user: { id: 'coach' } } as any)
    await call()
    expect(route.readFor()).toBe('coach')

    vi.clearAllMocks()
    const acting = call({ 'x-act-as-user': 'athlete' })
    if (route.actingAs) {
      await acting
      expect(route.readFor()).toBe('athlete')
    } else {
      await expect(acting).rejects.toMatchObject({ statusCode: 403 })
      expect(route.readFor()).toBeUndefined()
    }
  })
})
