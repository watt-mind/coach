import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context?.params?.[key])

const teamInviteFindUnique = vi.fn()
const coachingInviteFindUnique = vi.fn()
const userFindUnique = vi.fn()
const getCoachAthleteInviteByCode = vi.fn()
const checkRelationship = vi.fn()

const getServerSession = vi.fn()

vi.mock('../../../../server/utils/session', () => ({ getServerSession }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    teamInvite: { findUnique: teamInviteFindUnique },
    coachingInvite: { findUnique: coachingInviteFindUnique },
    user: { findUnique: userFindUnique }
  }
}))

vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))

vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    getCoachAthleteInviteByCode,
    checkRelationship
  }
}))

describe('join code endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    teamInviteFindUnique.mockResolvedValue(null)
    coachingInviteFindUnique.mockResolvedValue(null)
  })

  it('returns branded coach join data for coach-generated athlete invites', async () => {
    getCoachAthleteInviteByCode.mockResolvedValue({
      id: 'invite-1',
      coachId: 'coach-1',
      code: 'ABC12345',
      status: 'PENDING',
      expiresAt: new Date('2026-12-31T00:00:00Z'),
      email: 'athlete@example.com',
      coach: {
        id: 'coach-1',
        name: 'Coach Jane',
        email: 'jane@example.com',
        image: null
      }
    })
    userFindUnique.mockResolvedValue({
      id: 'coach-1',
      name: 'Coach Jane',
      email: 'jane@example.com',
      image: null,
      visibility: 'Public',
      publicAuthorSlug: 'legacy-jane',
      publicDisplayName: 'Coach Jane',
      publicBio: 'Bio',
      publicLocation: 'Budapest',
      publicWebsiteUrl: 'https://example.com',
      publicSocialLinks: [],
      publicCoachingBrand: 'Summit',
      coachProfileEnabled: true,
      coachProfileSlug: 'coach-jane',
      coachPublicPage: {
        settings: {
          enabled: true,
          slug: 'coach-jane',
          displayName: 'Coach Jane'
        },
        joinPage: {
          enabled: true,
          headline: 'Join Coach Jane'
        }
      }
    })

    const mod = await import('../../../../server/api/join/[code].get')
    const result = await mod.default({ context: { params: { code: 'abc12345' } } } as any)

    expect(result.type).toBe('ATHLETE_INVITE')
    expect(result).not.toHaveProperty('email')
    expect(result.coachJoin!.coach.name).toBe('Coach Jane')
    expect(result.coachJoin!.joinPage.headline).toBe('Join Coach Jane')
    expect(result.coachJoin!.activeInviteCode).toBe('ABC12345')
  })

  it('names who sent a team invite, when known (CW-1163)', async () => {
    const invite = {
      id: 'invite-1',
      teamId: 'team-1',
      role: 'ATHLETE',
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
      team: { id: 'team-1', name: 'Climbers', description: null },
      group: null
    }
    const mod = await import('../../../../server/api/join/[code].get')
    const get = () => mod.default({ context: { params: { code: 'abc12345' } } } as any)

    teamInviteFindUnique.mockResolvedValue({ ...invite, invitedBy: { name: 'Coach Jane' } })
    await expect(get()).resolves.toMatchObject({ type: 'TEAM', invitedByName: 'Coach Jane' })

    teamInviteFindUnique.mockResolvedValue({ ...invite, invitedBy: null })
    await expect(get()).resolves.toMatchObject({ type: 'TEAM', invitedByName: null })
  })

  it('tells a coach who opens their own invite that there is nothing to accept', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'coach-1' } })
    getCoachAthleteInviteByCode.mockResolvedValue({
      id: 'invite-1',
      coachId: 'coach-1',
      code: 'ABC12345',
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
      coach: { id: 'coach-1', name: 'Coach Jane', email: 'jane@example.com', image: null }
    })
    userFindUnique.mockResolvedValue(null)

    const mod = await import('../../../../server/api/join/[code].get')
    const get = () => mod.default({ context: { params: { code: 'abc12345' } } } as any)

    await expect(get()).resolves.toMatchObject({ isOwnInvite: true })

    getServerSession.mockResolvedValue({ user: { id: 'athlete-1' } })
    checkRelationship.mockResolvedValue(true)
    await expect(get()).resolves.toMatchObject({ isOwnInvite: false, isConnected: true })
    expect(checkRelationship).toHaveBeenCalledExactlyOnceWith('coach-1', 'athlete-1')
  })
})
