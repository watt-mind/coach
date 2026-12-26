import { beforeEach, describe, expect, it, vi } from 'vitest'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    coachingRelationship: { findFirst: vi.fn() },
    coachingInvite: {
      findUnique: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    }
  }
}))

describe('coachingRepository.acceptAthleteInviteForCoach', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps public coach invites pending after accept', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        id: 'invite-public',
        coachId: 'coach-1',
        email: null,
        code: 'PUBLICCOACH',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000),
        acceptedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        coach_id: 'coach-1',
        coach_name: 'Coach',
        coach_email: 'coach@example.com',
        coach_image: null
      }
    ] as any)

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'athlete-1',
      email: 'athlete@example.com'
    } as any)

    const executeRaw = vi.fn().mockResolvedValue(1)
    const upsert = vi.fn().mockResolvedValue({ coachId: 'coach-1', athleteId: 'athlete-1' })

    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        coachingRequest: { updateMany: vi.fn() },
        coachingRelationship: { upsert },
        $executeRaw: executeRaw
      })
    )

    await coachingRepository.acceptAthleteInviteForCoach('athlete-1', 'PUBLICCOACH')

    expect(upsert).toHaveBeenCalled()
    const sql = executeRaw.mock.calls[0][0].strings.join('')
    expect(sql).toContain('UPDATE "CoachAthleteInvite"')
    expect(sql).toContain('"status" = \'PENDING\'')
    expect(sql).toContain('"expiresAt" > NOW()')
    expect(sql).not.toContain('"status" = \'ACCEPTED\'')
  })

  it.each([
    ['email-bound invite', 'athlete@example.com'],
    ['public invite', null]
  ])('creates no relationship when claiming a %s matches no active row', async (_label, email) => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        id: 'invite-race',
        coachId: 'coach-1',
        email,
        code: 'RACECODE12',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000),
        acceptedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        coach_id: 'coach-1',
        coach_name: 'Coach',
        coach_email: 'coach@example.com',
        coach_image: null
      }
    ] as any)

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'athlete-1',
      email: 'athlete@example.com'
    } as any)

    const executeRaw = vi.fn().mockResolvedValue(0)
    const upsert = vi.fn()

    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        coachingRequest: { updateMany: vi.fn() },
        coachingRelationship: { upsert },
        $executeRaw: executeRaw
      })
    )

    await expect(
      coachingRepository.acceptAthleteInviteForCoach('athlete-1', 'RACECODE12')
    ).rejects.toThrow('Invalid or expired invite code')

    expect(upsert).not.toHaveBeenCalled()
  })
})

describe('coachingRepository.connectAthleteWithCode', () => {
  const updateMany = vi.fn()
  const upsert = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.coachingInvite.findUnique).mockResolvedValue({
      id: 'invite-1',
      athleteId: 'athlete-1',
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000)
    } as any)
    upsert.mockResolvedValue({ coachId: 'coach-1', athleteId: 'athlete-1' })
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
      callback({
        coachingInvite: { updateMany, update: vi.fn() },
        coachingRequest: { updateMany: vi.fn() },
        coachingRelationship: { upsert }
      })
    )
  })

  it('claims the pending invite and creates the relationship', async () => {
    updateMany.mockResolvedValue({ count: 1 })

    await expect(coachingRepository.connectAthleteWithCode('coach-1', 'CODE')).resolves.toEqual({
      coachId: 'coach-1',
      athleteId: 'athlete-1'
    })
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'invite-1', status: 'PENDING', expiresAt: { gt: expect.any(Date) } },
      data: { status: 'ACCEPTED', usedBy: 'coach-1' }
    })
  })

  it('creates no relationship when another redemption claimed the invite first', async () => {
    updateMany.mockResolvedValue({ count: 0 })

    await expect(coachingRepository.connectAthleteWithCode('coach-2', 'CODE')).rejects.toThrow(
      'Invalid or expired invite code'
    )
    expect(upsert).not.toHaveBeenCalled()
  })
})

it.each([
  ['coach@example.com', 400, 'You cannot invite your own email address'],
  ['athlete@example.com', 409, 'This athlete is already connected to you']
] as const)('reports why %s cannot be invited', async (email, statusCode, message) => {
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ email: 'Coach@example.com' } as any)
  vi.mocked(prisma.coachingRelationship.findFirst).mockResolvedValue({ id: 'relationship' } as any)
  await expect(
    coachingRepository.createAthleteInviteForCoach('coach', email)
  ).rejects.toMatchObject({ statusCode, message })
})
