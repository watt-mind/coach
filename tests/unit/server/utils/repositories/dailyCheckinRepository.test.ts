import { describe, it, expect, vi, beforeEach } from 'vitest'
import { dailyCheckinRepository } from '../../../../../server/utils/repositories/dailyCheckinRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    dailyCheckin: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    }
  }
}))

describe('dailyCheckinRepository', () => {
  const userId = 'user-123'
  const checkinId = 'checkin-1'
  const mockCheckin = {
    id: checkinId,
    userId,
    date: new Date(),
    questions: [],
    openingRemark: 'Good morning!',
    status: 'COMPLETED'
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('update', () => {
    it('should update openingRemark', async () => {
      vi.mocked(prisma.dailyCheckin.update).mockResolvedValue(mockCheckin as any)

      await dailyCheckinRepository.update(checkinId, {
        openingRemark: 'New remark'
      })

      expect(prisma.dailyCheckin.update).toHaveBeenCalledWith({
        where: { id: checkinId },
        data: { openingRemark: 'New remark' }
      })
    })
  })
})

it.each(['PROCESSING', 'COMPLETED', 'FAILED'])(
  'only replaces unchanged questions when %s',
  async (status) => {
    const previous = [{ id: 'q', answer: null }]
    let questions: any = [{ id: 'q', answer: 'YES' }]
    vi.mocked(prisma.dailyCheckin.updateMany).mockImplementation((async ({ where, data }: any) => {
      const matches = (condition: any): boolean =>
        (!condition.OR || condition.OR.some(matches)) &&
        (!condition.status ||
          condition.status === status ||
          condition.status.in?.includes(status)) &&
        (!condition.questions ||
          JSON.stringify(condition.questions.equals) === JSON.stringify(questions))
      if (!matches(where)) return { count: 0 }
      questions = data.questions
      return { count: 1 }
    }) as any)
    const replace = () =>
      dailyCheckinRepository.updateIfStatus(
        'c1',
        ['PROCESSING', 'FAILED'],
        { questions: [{ id: 'new' }] },
        previous
      )
    expect(await replace()).toBe(false)
    expect(questions[0].answer).toBe('YES')
    questions = previous
    expect(await replace()).toBe(true)
  }
)
