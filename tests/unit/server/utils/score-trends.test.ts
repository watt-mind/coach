import { describe, expect, it, vi } from 'vitest'
import { fingerprintWorkouts, keepCurrentTrends } from '../../../../server/utils/score-trends'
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
  it('drops an explanation when one of two matching walks is deleted', async () => {
    const date = new Date()
    date.setUTCDate(date.getUTCDate() - 1)
    date.setUTCHours(8, 0, 0, 0)
    const morning = { date, title: 'Commute', type: 'Walk', durationSec: 1800, overallScore: 6 }
    const evening = { ...morning, date: new Date(date.getTime() + 10 * 3600_000) }
    const explained = {
      ...trend(7, 6),
      analysisData: { workoutFingerprints: fingerprintWorkouts([morning, evening]) }
    }

    vi.mocked(workoutRepository.getForUser).mockResolvedValue([evening, morning] as any)
    await expect(keepCurrentTrends('user-1', 'UTC', [explained])).resolves.toEqual([explained])
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([morning] as any)
    await expect(keepCurrentTrends('user-1', 'UTC', [explained])).resolves.toEqual([])
  })

  it('leaves out explanations of scores that the data no longer gives', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { date: new Date(), overallScore: 6 }
    ] as any)

    // 9 was the score with a workout that is deleted now, and no nutrition day is left
    await expect(
      keepCurrentTrends('user-1', 'UTC', [trend(7, 6), trend(30, 9), trend(7, 8, 'nutrition')])
    ).resolves.toEqual([trend(7, 6)])
  })

  it('leaves out explanations of a workout that was changed since, not for a new one', async () => {
    const ride = {
      date: new Date(),
      title: 'Tempo',
      type: 'Ride',
      durationSec: 3600,
      overallScore: 6
    }
    const explained = {
      ...trend(7, 6),
      analysisData: { workoutFingerprints: fingerprintWorkouts([ride]) }
    }
    const keep = (workouts: any[], timezone = 'UTC') => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValue(workouts)
      return keepCurrentTrends('user-1', timezone, [explained])
    }

    await expect(keep([ride])).resolves.toEqual([explained])
    // Their local day differs from the UTC one at any time of the day in one of these two
    for (const zone of ['Pacific/Kiritimati', 'Etc/GMT+12']) {
      await expect(keep([ride], zone)).resolves.toEqual([explained])
    }
    await expect(keep([{ ...ride, title: 'New' }, ride])).resolves.toEqual([explained])
    await expect(keep([{ ...ride, title: 'Easy' }])).resolves.toEqual([])
    await expect(keep([{ ...ride, rpe: 9 }])).resolves.toEqual([])
  })
})
