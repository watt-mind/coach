import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ requiredScopes: vi.fn() }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async (_event: unknown, scopes: string[]) => {
    h.requiredScopes(scopes)
    throw new Error('stop after the scope check')
  }
}))

// What the mobile companion loads on its tabs (Today, Log, Plan, Coach and More)
const tabReads = {
  'recommendations/today': () => import('../../../../../server/api/recommendations/today.get'),
  'checkin/today': () => import('../../../../../server/api/checkin/today.get'),
  workouts: () => import('../../../../../server/api/workouts/index.get'),
  'planned-workouts': () => import('../../../../../server/api/planned-workouts/index.get'),
  wellness: () => import('../../../../../server/api/wellness/index.get'),
  nutrition: () => import('../../../../../server/api/nutrition/index.get'),
  'performance/pmc': () => import('../../../../../server/api/performance/pmc.get'),
  'plans/active': () => import('../../../../../server/api/plans/active.get'),
  plans: () => import('../../../../../server/api/plans/index.get'),
  availability: () => import('../../../../../server/api/availability/index.get'),
  'chat/rooms': () => import('../../../../../server/api/chat/rooms.get'),
  goals: () => import('../../../../../server/api/goals/index.get'),
  profile: () => import('../../../../../server/api/profile/index.get')
}

const { E2E_DEFAULT_SCOPES } = await import('../../../../../server/api/__e2e/token.post')

it.each(Object.entries(tabReads))(
  'lets the default E2E token read %s (CW-733)',
  async (_route, load) => {
    h.requiredScopes.mockClear()
    const handler = (await load()).default as any

    await expect(handler({})).rejects.toThrow('stop after the scope check')

    const [scopes] = h.requiredScopes.mock.calls[0]!
    expect(scopes.length).toBeGreaterThan(0)
    expect(E2E_DEFAULT_SCOPES).toEqual(expect.arrayContaining(scopes))
  }
)

it('gives the default E2E token every scope of the mobile companion (CW-733)', () => {
  // COMPANION_SCOPES in src/auth/scopes.ts of the mobile app
  expect(E2E_DEFAULT_SCOPES).toEqual(
    expect.arrayContaining([
      'profile:read',
      'profile:write',
      'workout:read',
      'workout:write',
      'health:read',
      'health:write',
      'nutrition:read',
      'nutrition:write',
      'recommendation:read',
      'plan:read',
      'plan:write',
      'goal:read',
      'goal:write',
      'availability:read',
      'availability:write',
      'performance:read',
      'chat:read',
      'chat:write',
      'offline_access'
    ])
  )
})
