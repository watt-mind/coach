import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, getAccessToken, getServerSession, validateApiKey } = vi.hoisted(() => ({
  db: { prisma: {} as any },
  getAccessToken: vi.fn(),
  getServerSession: vi.fn(),
  validateApiKey: vi.fn()
}))

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ public: { siteUrl: 'https://coachwatts.com' } })
}))
vi.mock('../../../../../server/utils/db', () => db)
vi.mock('../../../../../server/utils/session', () => ({ getServerSession }))
vi.mock('../../../../../server/utils/auth-api-key', () => ({ validateApiKey }))
vi.mock('../../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { getAccessToken }
}))
const found = { getById: vi.fn(async () => ({ id: 'resource-1' })) }
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getById: () => found.getById() }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getById: () => found.getById() }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { getById: () => found.getById() }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://coachwatts.com' } }))

const user = { id: 'user-1', deactivatedAt: null }
const shareToken = { findFirst: vi.fn(), create: vi.fn() }
const findFirst = async () => ({ id: 'resource-1' })
Object.assign(db.prisma, {
  user: { findUnique: async () => user },
  oAuthToken: { update: async () => ({}) },
  report: { findFirst },
  trainingPlan: { findFirst },
  wellness: { findFirst },
  chatRoom: { findFirst },
  shareToken
})
vi.stubGlobal('prisma', db.prisma)

const scopes = [
  ['WORKOUT', 'workout:read'],
  ['PLANNED_WORKOUT', 'workout:read'],
  ['NUTRITION', 'nutrition:read'],
  ['WELLNESS', 'health:read'],
  ['CHAT_ROOM', 'chat:read'],
  ['REPORT', 'profile:read'],
  ['TRAINING_PLAN', 'plan:read']
] as const
const allScopes = [...new Set(scopes.map(([, scope]) => scope))]

async function share(resourceType: unknown) {
  const { default: handler } = await import('../../../../../server/api/share/generate.post')
  const headers = { authorization: 'Bearer token' }
  return handler({
    headers,
    context: {},
    node: { req: { headers, socket: { remoteAddress: '127.0.0.1' } } },
    body: { resourceType, resourceId: 'resource-1' }
  } as any)
}

function grantScopes(granted: string[]) {
  getAccessToken.mockResolvedValue({
    id: 'oauth-1',
    appId: 'app-1',
    user,
    scopes: granted,
    resource: null,
    accessTokenExpiresAt: new Date(Date.now() + 60_000)
  })
}

describe('POST /api/share/generate scopes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue(null)
    validateApiKey.mockResolvedValue(null)
    shareToken.findFirst.mockResolvedValue(null)
    shareToken.create.mockResolvedValue({ token: 'share-1' })
  })

  it.each(scopes)('shares %s with only %s', async (resourceType, scope) => {
    grantScopes([scope])
    await expect(share(resourceType)).resolves.toMatchObject({ token: 'share-1' })
  })

  it.each(scopes)('refuses %s with every scope except %s', async (resourceType, scope) => {
    grantScopes(allScopes.filter((other) => other !== scope))
    await expect(share(resourceType)).rejects.toMatchObject({ statusCode: 403 })
    expect(shareToken.findFirst).not.toHaveBeenCalled()
    expect(shareToken.create).not.toHaveBeenCalled()
  })

  it.each(['TELEGRAM_LINK', 'constructor', ['WORKOUT']])(
    'answers 400 for the unknown type %j',
    async (resourceType) => {
      grantScopes(allScopes)
      await expect(share(resourceType)).rejects.toMatchObject({ statusCode: 400 })
      expect(shareToken.create).not.toHaveBeenCalled()
    }
  )

  it.each(scopes)('shares %s from a session and with an API key', async (resourceType) => {
    getServerSession.mockResolvedValueOnce({ user: { id: 'user-1' } })
    await expect(share(resourceType)).resolves.toMatchObject({ token: 'share-1' })

    validateApiKey.mockResolvedValueOnce(user)
    await expect(share(resourceType)).resolves.toMatchObject({ token: 'share-1' })
    expect(getAccessToken).not.toHaveBeenCalled()
  })
})
