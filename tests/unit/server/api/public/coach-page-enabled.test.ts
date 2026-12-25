import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', () => 'legacy-jane')
vi.stubGlobal('readBody', async () => ({ answers: [] }))

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }))

vi.mock('#auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'athlete-1' }))
}))
vi.mock('../../../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { user: { findFirst } } }))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    getActivePublicAthleteInviteForCoach: vi.fn(async () => null),
    createCoachingRequestForAthlete: vi.fn(async () => ({ id: 'request-1', status: 'PENDING' }))
  }
}))

/** Evaluates the AND / OR / equality / `not` filters these lookups use. */
function matches(row: any, where: any): boolean {
  return Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === 'AND') return value.every((part: any) => matches(row, part))
    if (key === 'OR') return value.some((part: any) => matches(row, part))
    if (value && typeof value === 'object') return row[key] !== value.not
    return row[key] === value
  })
}

// A page reached by the older author slug only.
function coach(coachProfileEnabled: boolean) {
  return {
    id: 'coach-1',
    name: 'Coach Jane',
    visibility: 'Public',
    publicAuthorSlug: 'legacy-jane',
    coachProfileSlug: 'coach-jane',
    coachProfileEnabled,
    coachPublicPage: null,
    deactivatedAt: null,
    trainingPlans: []
  }
}

const handlers = {
  profile: () => import('../../../../../server/api/public/coaches/[slug].get'),
  join: () => import('../../../../../server/api/public/coaches/[slug]/join.get'),
  start: () => import('../../../../../server/api/public/coaches/[slug]/start.get'),
  'start request': () =>
    import('../../../../../server/api/public/coaches/[slug]/start/request.post')
}

describe.each(Object.entries(handlers))('public coach %s endpoint', (_name, load) => {
  let enabled = true

  beforeEach(() => {
    findFirst.mockImplementation(async ({ where }: any) =>
      matches(coach(enabled), where) ? coach(enabled) : null
    )
  })

  it('returns 404 for a disabled page that keeps its slug', async () => {
    enabled = false
    const { default: handler } = await load()

    await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 404 })
  })

  it('serves an enabled page reached by the legacy author slug', async () => {
    enabled = true
    const { default: handler } = await load()

    const result = await (handler as any)({}).catch((error: any) => error)

    // The start request then validates its form answers; only the lookup matters here.
    expect(result.statusCode).not.toBe(404)
  })
})
