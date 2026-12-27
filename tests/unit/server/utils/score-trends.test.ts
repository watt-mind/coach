import { describe, expect, it, vi } from 'vitest'
import { keepCurrentTrends } from '../../../../server/utils/score-trends'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'

vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))

const trend = (period: number, score: number, type = 'workout') => ({
  type,
  period,
  metric: 'overall',
  score
})

describe('keepCurrentTrends', () => {
  it('leaves out explanations of scores that the data no longer gives', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { date: new Date(), overallScore: 6 }
    ] as any)

    // 9 was the score with a workout that is deleted now, and no nutrition day is left
    await expect(
      keepCurrentTrends('user-1', 'UTC', [trend(7, 6), trend(30, 9), trend(7, 8, 'nutrition')])
    ).resolves.toEqual([trend(7, 6)])
  })
})
