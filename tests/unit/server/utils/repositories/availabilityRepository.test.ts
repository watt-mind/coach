import { beforeEach, describe, expect, it, vi } from 'vitest'
import { availabilityRepository } from '../../../../../server/utils/repositories/availabilityRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    trainingAvailability: { deleteMany: vi.fn(), createMany: vi.fn() }
  }
}))

const lock = Symbol('queryRaw')
const clear = Symbol('deleteMany')
const create = Symbol('createMany')

describe('availabilityRepository.updateSchedule', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.$queryRaw).mockReturnValue(lock as any)
    vi.mocked(prisma.trainingAvailability.deleteMany).mockReturnValue(clear as any)
    vi.mocked(prisma.trainingAvailability.createMany).mockReturnValue(create as any)
  })

  it('clears and recreates the schedule in one transaction for that user', async () => {
    vi.mocked(prisma.$transaction).mockResolvedValue([[], { count: 7 }, { count: 1 }] as any)

    const result = await availabilityRepository.updateSchedule('user-1', [
      { dayOfWeek: 1, morning: true }
    ])

    expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith([lock, clear, create])
    expect(prisma.trainingAvailability.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' }
    })
    expect(prisma.trainingAvailability.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ userId: 'user-1', dayOfWeek: 1, morning: true })]
    })
    expect(result).toEqual({ count: 1 })
  })

  it('replaces only the given days in updateDays', async () => {
    vi.mocked(prisma.$transaction).mockResolvedValue([[], { count: 1 }, { count: 1 }] as any)
    await availabilityRepository.updateDays('user-1', [{ dayOfWeek: 2, morning: true }])

    expect(prisma.trainingAvailability.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', dayOfWeek: { in: [2] } }
    })
  })

  it('adds a new rest day only where nothing is stored', async () => {
    vi.mocked(prisma.$transaction).mockResolvedValue([[], { count: 1 }, { count: 1 }] as any)
    await availabilityRepository.updateDays('user-1', [
      { dayOfWeek: 1, morning: true },
      { dayOfWeek: 2, slots: [], isNew: true }
    ])

    expect(prisma.trainingAvailability.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', dayOfWeek: { in: [1] } }
    })
    expect(prisma.trainingAvailability.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ dayOfWeek: 1 }),
        expect.objectContaining({ dayOfWeek: 2, morning: false })
      ],
      skipDuplicates: true
    })
  })

  it('surfaces a failed insert instead of reporting success', async () => {
    vi.mocked(prisma.$transaction).mockRejectedValue(new Error('insert failed'))
    await expect(
      availabilityRepository.updateSchedule('user-1', [{ dayOfWeek: 1 }])
    ).rejects.toThrow('insert failed')
  })
})
