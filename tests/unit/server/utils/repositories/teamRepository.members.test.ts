import { beforeEach, describe, expect, it, vi } from 'vitest'
import { teamRepository } from '../../../../../server/utils/repositories/teamRepository'
import { prisma } from '../../../../../server/utils/db'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

const members = vi.hoisted(() => new Map<string, any>())

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(async (steps: any[]) => Promise.all(steps)),
    athleteGroupMember: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    teamMember: {
      delete: vi.fn(async ({ where }: any) => {
        const member = members.get(where.teamId_userId.userId)
        members.delete(where.teamId_userId.userId)
        return member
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

describe('teamRepository.removeTeamMember', () => {
  it("also takes the athlete out of the team's groups", async () => {
    members.set('target', { userId: 'target', role: 'ATHLETE', status: 'ACTIVE' })

    await expect(teamRepository.removeTeamMember('team-1', 'target')).resolves.toMatchObject({
      userId: 'target'
    })

    expect(members.has('target')).toBe(false)
    expect(prisma.athleteGroupMember.deleteMany).toHaveBeenCalledWith({
      where: { athleteId: 'target', group: { teamId: 'team-1' } }
    })
  })
})
