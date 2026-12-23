import { beforeEach, describe, expect, it, vi } from 'vitest'
import { teamRepository } from '../../../../../server/utils/repositories/teamRepository'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

const members = vi.hoisted(() => new Map<string, any>())

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    teamMember: {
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
