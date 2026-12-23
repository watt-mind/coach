import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { recalculateStressAfterDate } from '../../../../../server/utils/calculate-workout-stress'
import { WhoopService } from '../../../../../server/utils/services/whoopService'

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    workout: { findFirst: vi.fn(), deleteMany: vi.fn() },
    personalBest: { findMany: vi.fn(async () => []) }
  }
  prisma.$transaction = vi.fn(async (run: any) => run(prisma))
  return { prisma }
})
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/whoop', () => ({}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({}))
vi.mock('../../../../../server/utils/services/wellness-analysis', () => ({}))

describe('Whoop workout deletion', () => {
  const date = new Date('2026-03-02')
  const remove = () => WhoopService.processWebhookEvent('user', 'workout.deleted', { id: 'w1' })

  beforeEach(() => vi.clearAllMocks())

  it('recalculates training load from the day of the deleted workout', async () => {
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ date, isDuplicate: false } as any)

    await remove()

    expect(prisma.workout.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user', source: 'whoop', externalId: 'w1' }
    })
    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user', date]])
  })

  it.each([null, { date, isDuplicate: true }])(
    'skips it when the workout (%j) did not count',
    async (workout) => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(workout as any)

      await remove()

      expect(recalculateStressAfterDate).not.toHaveBeenCalled()
    }
  )
})
