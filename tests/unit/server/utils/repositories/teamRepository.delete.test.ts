import { describe, expect, it, vi } from 'vitest'
import { teamRepository } from '../../../../../server/utils/repositories/teamRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    team: { delete: vi.fn() }
  }
}))

describe('teamRepository.deleteTeam', () => {
  it('locks the team, then deletes its groups and the team in one transaction', async () => {
    const calls: string[] = []
    const tx = {
      $queryRaw: vi.fn(async () => calls.push('lock')),
      athleteGroup: { deleteMany: vi.fn(async () => calls.push('groups')) },
      team: { delete: vi.fn(async () => calls.push('team')) }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    await teamRepository.deleteTeam('team-1')

    expect(calls).toEqual(['lock', 'groups', 'team'])
    // Group memberships cascade with the group; private groups have no teamId.
    expect(tx.athleteGroup.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { teamId: 'team-1' }
    })
    expect(tx.team.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'team-1' } })
    expect(prisma.team.delete).not.toHaveBeenCalled()
  })
})
