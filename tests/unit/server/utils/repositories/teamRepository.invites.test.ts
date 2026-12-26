import { beforeEach, describe, expect, it, vi } from 'vitest'
import { teamRepository } from '../../../../../server/utils/repositories/teamRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    teamInvite: {
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    }
  }
}))

describe('teamRepository.acceptInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('accepts email-restricted invites with case-insensitive email match', async () => {
    vi.mocked(prisma.teamInvite.findUnique).mockResolvedValue({
      id: 'invite-1',
      teamId: 'team-1',
      email: 'john@example.com',
      role: 'ATHLETE',
      groupId: null,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
      code: 'ABCDEFGH12'
    } as any)

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      email: 'John@Example.com'
    } as any)

    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    const upsert = vi.fn().mockResolvedValue({ teamId: 'team-1', userId: 'user-1' })

    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        teamMember: { upsert, updateMany: vi.fn() },
        teamInvite: { updateMany }
      })
    )

    await teamRepository.acceptInvite('user-1', 'ABCDEFGH12')

    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'invite-1', status: 'PENDING', expiresAt: { gt: expect.any(Date) } },
      data: { status: 'ACCEPTED' }
    })
  })

  it('keeps public team invites pending after accept', async () => {
    vi.mocked(prisma.teamInvite.findUnique).mockResolvedValue({
      id: 'invite-2',
      teamId: 'team-1',
      email: null,
      role: 'ATHLETE',
      groupId: null,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
      code: 'PUBLICCODE1'
    } as any)

    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    const upsert = vi.fn().mockResolvedValue({ teamId: 'team-1', userId: 'user-2' })

    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        teamMember: { upsert, updateMany: vi.fn() },
        teamInvite: { updateMany }
      })
    )

    await teamRepository.acceptInvite('user-2', 'PUBLICCODE1')

    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'invite-2', status: 'PENDING', expiresAt: { gt: expect.any(Date) } },
      data: { status: 'PENDING' }
    })
    expect(upsert).toHaveBeenCalled()
  })

  it.each([
    ['email-restricted', 'john@example.com'],
    ['public', null]
  ])('grants nothing when a %s invite is revoked after it was read', async (_name, email) => {
    vi.mocked(prisma.teamInvite.findUnique).mockResolvedValue({
      id: 'invite-3',
      teamId: 'team-1',
      email,
      role: 'ADMIN',
      groupId: 'group-1',
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
      code: 'REVOKED123'
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ email: 'john@example.com' } as any)

    const tx = {
      teamInvite: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      teamMember: { upsert: vi.fn() },
      athleteGroupMember: { upsert: vi.fn() }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    await expect(teamRepository.acceptInvite('user-1', 'REVOKED123')).rejects.toThrow(
      'Invalid or expired invite code'
    )
    expect(tx.teamMember.upsert).not.toHaveBeenCalled()
    expect(tx.athleteGroupMember.upsert).not.toHaveBeenCalled()
  })
})

describe('teamRepository.acceptInvite roles', () => {
  const accept = async (inviteRole: string, current?: { role: string; status: string }) => {
    let member: any = current && { ...current }
    vi.mocked(prisma.teamInvite.findUnique).mockResolvedValue({
      id: 'invite-4',
      teamId: 'team-1',
      email: null,
      role: inviteRole,
      groupId: null,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000)
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ email: 'john@example.com' } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        teamInvite: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        teamMember: {
          updateMany: vi.fn(async ({ where, data }: any) => {
            const [inactive, lower] = where.OR
            if (
              member &&
              (member.status !== inactive.status.not || lower.role.in.includes(member.role))
            ) {
              Object.assign(member, data)
            }
          }),
          upsert: vi.fn(async ({ update, create }: any) => {
            member = member ? Object.assign(member, update) : { status: 'ACTIVE', ...create }
            return member
          })
        }
      })
    )
    return teamRepository.acceptInvite('user-1', 'CODE')
  }

  it.each([
    ['OWNER', 'ATHLETE'],
    ['OWNER', 'ADMIN'],
    ['ADMIN', 'COACH'],
    ['COACH', 'ATHLETE']
  ])('keeps an active %s who accepts a %s invite', async (role, inviteRole) => {
    await expect(accept(inviteRole, { role, status: 'ACTIVE' })).resolves.toMatchObject({
      role,
      status: 'ACTIVE'
    })
  })

  it.each([
    ['ATHLETE', 'COACH'],
    ['COACH', 'ADMIN']
  ])('raises an active %s to %s', async (role, inviteRole) => {
    await expect(accept(inviteRole, { role, status: 'ACTIVE' })).resolves.toMatchObject({
      role: inviteRole
    })
  })

  it('gives an inactive or new member the invited role', async () => {
    await expect(accept('ATHLETE', { role: 'ADMIN', status: 'INACTIVE' })).resolves.toMatchObject({
      role: 'ATHLETE',
      status: 'ACTIVE'
    })
    await expect(accept('COACH')).resolves.toMatchObject({ role: 'COACH', status: 'ACTIVE' })
  })
})

describe('teamRepository.createTeamInvite (CW-1163)', () => {
  it('records who sent the invite', async () => {
    await teamRepository.createTeamInvite('team-1', { role: 'ATHLETE' }, 'coach-1')

    expect(prisma.teamInvite.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ teamId: 'team-1', invitedById: 'coach-1' })
    })
  })
})

it('reports a withdrawn team invite as missing', async () => {
  vi.mocked(prisma.teamInvite.updateMany).mockResolvedValue({ count: 0 })
  await expect(teamRepository.revokeInvite('team', 'invite')).rejects.toMatchObject({
    statusCode: 404,
    message: 'Invite not found'
  })
})
