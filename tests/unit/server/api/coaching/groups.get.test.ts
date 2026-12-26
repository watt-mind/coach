import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getGroupDetailsMock, findManyRelationshipsMock } = vi.hoisted(() => ({
  getGroupDetailsMock: vi.fn(),
  findManyRelationshipsMock: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'group-1')
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    coachingRelationship: {
      findMany: findManyRelationshipsMock
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: {
    getGroupDetails: getGroupDetailsMock
  }
}))

describe('GET /api/coaching/groups/[id] private group filtering', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns only actively coached athletes in a private coach group', async () => {
    getGroupDetailsMock.mockResolvedValue({
      id: 'group-1',
      coachId: 'coach-1',
      teamId: null,
      members: [
        { athleteId: 'active-athlete', athlete: { id: 'active-athlete', email: 'a@example.com' } },
        { athleteId: 'former-athlete', athlete: { id: 'former-athlete', email: 'f@example.com' } }
      ]
    })
    findManyRelationshipsMock.mockResolvedValue([{ athleteId: 'active-athlete' }])

    const { default: handler } = await import('../../../../../server/api/coaching/groups/[id].get')
    const result = await handler({ context: {} } as any)

    expect(result.members.map((member: any) => member.athleteId)).toEqual(['active-athlete'])
  })
})
