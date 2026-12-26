import { beforeEach, describe, expect, it, vi } from 'vitest'
import { teamRepository } from '../../../../../server/utils/repositories/teamRepository'
import { prisma } from '../../../../../server/utils/db'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

const members = vi.hoisted(() => new Map<string, any>())

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(async (run: any) => run(prisma)),
    $queryRaw: vi.fn(async () => []),
    athleteGroup: { findMany: vi.fn() },
    coachingRelationship: { findMany: vi.fn(async () => [{ athleteId: 'coached' }]) },
    user: { findUnique: vi.fn(async ({ where }: any) => ({ email: `${where.id}@Example.com` })) },
    teamInvite: { updateMany: vi.fn(async () => ({ count: 1 })) },
    athleteGroupMember: {
      delete: vi.fn().mockResolvedValueOnce({}).mockRejectedValue({ code: 'P2025' }),
      deleteMany: vi.fn(async () => ({ count: 1 }))
    },
    teamMember: {
      findMany: vi.fn(async () => [{ userId: 'member' }]),
      delete: vi.fn(async ({ where }: any) => {
        const member = members.get(where.teamId_userId.userId)
        members.delete(where.teamId_userId.userId)
        return member
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const { userId } = where.teamId_userId
        members.set(userId, { ...members.get(userId), ...data })
        return members.get(userId)
      }),
      findUnique: vi.fn(async ({ where }: any) => members.get(where.teamId_userId.userId) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const member = members.get(where.userId)
        if (!member || member.status === where.status.not) return { count: 0 }
        Object.assign(member, data)
        return { count: 1 }
      }),
      upsert: vi.fn(async ({ where, update, create }: any) => {
        const userId = where.teamId_userId.userId
        const member = members.get(userId)
        if (member) return Object.assign(member, update)
        const created = { status: 'ACTIVE', ...create }
        members.set(userId, created)
        return created
      })
    }
  }
}))

vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    checkRelationship: vi.fn(),
    connectAthleteWithCode: vi.fn()
  }
}))

const paths = {
  'direct add': () => teamRepository.addAthleteToTeamByCoach('team-1', 'coach-1', 'target'),
  'personal code': () => teamRepository.addAthleteToTeamByPersonalCode('team-1', 'coach-1', 'CODE')
}

describe.each(Object.entries(paths))('teamRepository %s', (_name, add) => {
  beforeEach(() => {
    members.clear()
    members.set('coach-1', { userId: 'coach-1', role: 'COACH', status: 'ACTIVE' })
    vi.mocked(coachingRepository.checkRelationship).mockResolvedValue(true)
    vi.mocked(coachingRepository.connectAthleteWithCode).mockResolvedValue({
      athleteId: 'target'
    } as any)
  })

  it.each(['OWNER', 'ADMIN', 'COACH'])('keeps the role of an active %s', async (role) => {
    members.set('target', { userId: 'target', role, status: 'ACTIVE' })

    await expect(add()).resolves.toMatchObject({ role, status: 'ACTIVE' })
  })

  it('adds a new member as ATHLETE', async () => {
    await expect(add()).resolves.toMatchObject({ role: 'ATHLETE', status: 'ACTIVE' })
  })

  it('reactivates an inactive member as ATHLETE', async () => {
    members.set('target', { userId: 'target', role: 'ADMIN', status: 'INACTIVE' })

    await expect(add()).resolves.toMatchObject({ role: 'ATHLETE', status: 'ACTIVE' })
  })
})

describe('open staff invites when somebody loses a role', () => {
  const revoked = () =>
    vi.mocked(prisma.teamInvite.updateMany).mock.calls.map(([args]) => (args as any).where)

  beforeEach(() => {
    vi.mocked(prisma.teamInvite.updateMany).mockClear()
    members.clear()
    members.set('admin', { teamId: 't', userId: 'admin', role: 'ADMIN', status: 'ACTIVE' })
    members.set('athlete', { teamId: 't', userId: 'athlete', role: 'ATHLETE', status: 'ACTIVE' })
  })

  it('ends those a removed admin sent or could know', async () => {
    await teamRepository.removeTeamMemberSafely('t', 'admin')
    expect(revoked()).toEqual([
      {
        teamId: 't',
        status: 'PENDING',
        role: { in: ['COACH', 'ADMIN', 'OWNER'] },
        OR: [
          { invitedById: 'admin' },
          { email: null, role: { in: ['COACH', 'ADMIN'] } },
          { email: 'admin@example.com' }
        ]
      }
    ])
  })

  it('ends only those above the new role', async () => {
    await teamRepository.updateMemberRoleSafely('t', 'admin', 'COACH')
    expect(revoked()[0].role).toEqual({ in: ['ADMIN', 'OWNER'] })
  })

  it('keeps invites when an athlete leaves or is promoted', async () => {
    await teamRepository.updateMemberRoleSafely('t', 'athlete', 'COACH')
    members.get('athlete').role = 'ATHLETE'
    await teamRepository.removeTeamMemberSafely('t', 'athlete')
    expect(revoked()).toEqual([])
  })
})

describe('teamRepository.removeTeamMemberSafely', () => {
  it("also takes the athlete out of the team's groups", async () => {
    members.set('target', { userId: 'target', role: 'ATHLETE', status: 'ACTIVE' })

    await expect(teamRepository.removeTeamMemberSafely('team-1', 'target')).resolves.toMatchObject({
      ok: true
    })

    expect(members.has('target')).toBe(false)
    expect(prisma.athleteGroupMember.deleteMany).toHaveBeenCalledWith({
      where: { athleteId: 'target', group: { teamId: 'team-1' } }
    })
  })
})

describe('teamRepository group lists', () => {
  it('leaves out athletes who left the team and counts the rest', async () => {
    const rows = (...ids: string[]) => ({
      members: ids.map((athleteId) => ({ athleteId })),
      _count: { members: ids.length }
    })
    vi.mocked((prisma as any).athleteGroup.findMany).mockResolvedValue([
      { id: 'group-1', teamId: 'team-1', ...rows('member', 'removed', 'coached') },
      { id: 'private', teamId: null, ...rows('removed') }
    ])

    await expect(teamRepository.getGroupsForCoach('coach-1')).resolves.toEqual([
      { id: 'group-1', teamId: 'team-1', ...rows('member', 'coached') },
      { id: 'private', teamId: null, ...rows('removed') }
    ])
  })
})

it('only lists private groups and groups with a current staff membership', async () => {
  vi.mocked(prisma.athleteGroup.findMany).mockResolvedValue([])
  await teamRepository.getGroupsForCoach('coach')
  expect(prisma.athleteGroup.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        coachId: 'coach',
        OR: [
          { teamId: null },
          {
            team: {
              members: {
                some: {
                  userId: 'coach',
                  status: 'ACTIVE',
                  role: { in: ['OWNER', 'ADMIN', 'COACH'] }
                }
              }
            }
          }
        ]
      }
    })
  )
})

it('allows repeating a group removal after the first write succeeds', async () => {
  vi.mocked(prisma.athleteGroupMember.deleteMany)
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValueOnce({ count: 0 })
  await teamRepository.removeAthleteFromGroup('group', 'athlete')
  await expect(teamRepository.removeAthleteFromGroup('group', 'athlete')).resolves.toEqual({
    count: 0
  })
  expect(prisma.athleteGroupMember.deleteMany).toHaveBeenLastCalledWith({
    where: { groupId: 'group', athleteId: 'athlete' }
  })
})
