import { beforeEach, describe, expect, it, vi } from 'vitest'
import { teamRepository } from '../../../../../server/utils/repositories/teamRepository'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'viewer' }))
}))

vi.mock('../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: { checkTeamAccess: vi.fn(), getTeamInvites: vi.fn() }
}))

vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.stubGlobal('getRouterParam', () => 'team-1')

const handler = (await import('../../../../../server/api/coaching/teams/[id]/invites.get'))
  .default as any

describe('GET /api/coaching/teams/[id]/invites', () => {
  beforeEach(() => {
    vi.mocked(teamRepository.getTeamInvites).mockResolvedValue([
      { role: 'ADMIN' },
      { role: 'COACH' },
      { role: 'ATHLETE' }
    ] as any)
  })

  it.each([
    ['OWNER', ['ADMIN', 'COACH', 'ATHLETE']],
    ['ADMIN', ['COACH', 'ATHLETE']],
    ['COACH', ['ATHLETE']]
  ])('returns the invites an %s may see', async (callerRole, visible) => {
    vi.mocked(teamRepository.checkTeamAccess).mockImplementation(async (_team, _user, roles) =>
      roles!.includes(callerRole as any)
    )

    const invites = await handler({ context: {} })

    expect(invites.map((invite: any) => invite.role)).toEqual(visible)
  })
})
