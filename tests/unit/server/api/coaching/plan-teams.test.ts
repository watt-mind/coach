import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findPlan, getTeamsForUser } = vi.hoisted(() => ({
  findPlan: vi.fn(),
  getTeamsForUser: vi.fn(async (userId: string) => [{ id: `team of ${userId}` }])
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { trainingPlan: { findFirst: findPlan } }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async (event: any) => event.context.session.user
}))
vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: { getTeamsForUser }
}))

const teams = async (user: object, planId?: string) => {
  const { default: handler } = await import('../../../../../server/api/coaching/teams/index.get')
  return handler({ query: { planId }, context: { session: { user } } } as any)
}
const acting = { id: 'athlete', originalUserId: 'coach', isCoaching: true }

describe('GET /api/coaching/teams for sharing a plan', () => {
  beforeEach(() => {
    findPlan.mockImplementation(async ({ where }: any) =>
      where.userId === 'coach' && where.id === 'of-coach' ? { id: 'of-coach' } : null
    )
  })

  it("offers the teams of the plan's owner", async () => {
    await expect(teams(acting, 'of-coach')).resolves.toEqual([{ id: 'team of coach' }])
    await expect(teams(acting, 'of-athlete')).resolves.toEqual([{ id: 'team of athlete' }])
  })

  it('stays with the teams of the user otherwise', async () => {
    await expect(teams(acting)).resolves.toEqual([{ id: 'team of athlete' }])
    await expect(teams({ id: 'athlete' }, 'of-coach')).resolves.toEqual([{ id: 'team of athlete' }])
    await expect(teams({ ...acting, isCoaching: false }, 'of-coach')).resolves.toEqual([
      { id: 'team of athlete' }
    ])
  })
})
