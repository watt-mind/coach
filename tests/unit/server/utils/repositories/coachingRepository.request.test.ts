import { beforeEach, describe, expect, it, vi } from 'vitest'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    coachingRequest: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn()
    }
  }
}))

describe('coachingRepository.createCoachingRequestForAthlete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique)
      .mockResolvedValueOnce({ id: 'coach-2' } as any)
      .mockResolvedValueOnce({
        id: 'athlete-1',
        name: 'Alex',
        email: 'alex@example.com',
        image: null,
        coaches: [
          {
            coach: {
              id: 'coach-1',
              name: 'Coach One',
              email: 'coach1@example.com'
            }
          }
        ]
      } as any)
  })

  it('includes activeCoaches when caller passes basic athleteSnapshot fields', async () => {
    vi.mocked((prisma as any).coachingRequest.findFirst).mockResolvedValue(null)
    vi.mocked((prisma as any).coachingRequest.create).mockImplementation(async ({ data }: any) => ({
      id: 'req-1',
      ...data
    }))

    const created = await coachingRepository.createCoachingRequestForAthlete({
      coachId: 'coach-2',
      athleteId: 'athlete-1',
      answers: [],
      athleteSnapshot: {
        name: 'Alex',
        email: 'alex@example.com',
        image: null
      }
    })

    expect(created.athleteSnapshot.activeCoaches).toEqual([
      {
        id: 'coach-1',
        name: 'Coach One',
        email: 'coach1@example.com'
      }
    ])
  })

  it('keeps a pending request that the athlete did not mean to replace', async () => {
    vi.mocked((prisma as any).coachingRequest.findFirst).mockResolvedValue({ id: 'req-existing' })

    await expect(
      coachingRepository.createCoachingRequestForAthlete({
        coachId: 'coach-2',
        athleteId: 'athlete-1',
        answers: []
      })
    ).rejects.toThrow('You already have a pending request with this coach')
    expect((prisma as any).coachingRequest.update).not.toHaveBeenCalled()
  })

  it('preserves activeCoaches when updating an existing pending request', async () => {
    vi.mocked((prisma as any).coachingRequest.findFirst).mockResolvedValue({ id: 'req-existing' })
    vi.mocked((prisma as any).coachingRequest.update).mockImplementation(async ({ data }: any) => ({
      id: 'req-existing',
      ...data
    }))

    const updated = await coachingRepository.createCoachingRequestForAthlete({
      coachId: 'coach-2',
      athleteId: 'athlete-1',
      answers: [],
      replacePending: true,
      athleteSnapshot: {
        name: 'Alex',
        email: 'alex@example.com',
        image: null
      }
    })

    expect(updated.athleteSnapshot.activeCoaches).toEqual([
      {
        id: 'coach-1',
        name: 'Coach One',
        email: 'coach1@example.com'
      }
    ])
  })
})
