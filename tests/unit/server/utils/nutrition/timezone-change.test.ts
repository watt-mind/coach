import { beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshDaysMovedByTimezone } from '../../../../../server/utils/nutrition/timezone-change'
import { refreshStoredFuelingPlans } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: vi.fn() } }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn(), markAnalysisOutdated: vi.fn() }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

const day = (date: string) => new Date(`${date}T00:00:00Z`)

describe('refreshDaysMovedByTimezone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { id: 'n-21', date: day('2026-12-21') },
      { id: 'n-22', date: day('2026-12-22') },
      { id: 'n-23', date: day('2026-12-23') }
    ] as any)
  })

  it('outdates and recalculates only the days a workout leaves or reaches', async () => {
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { date: new Date('2026-12-21T23:30:00Z') },
      { date: new Date('2026-12-23T10:00:00Z') }
    ] as any)

    await refreshDaysMovedByTimezone('user-1', 'UTC', 'Europe/Berlin')

    expect(
      vi.mocked(nutritionRepository.markAnalysisOutdated).mock.calls.map(([id]) => id)
    ).toEqual(['n-21', 'n-22'])
    expect(vi.mocked(refreshStoredFuelingPlans).mock.calls[0]![1]).toEqual([
      day('2026-12-21'),
      day('2026-12-22')
    ])
  })

  it('does nothing when no workout changes its day', async () => {
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { date: new Date('2026-12-23T10:00:00Z') }
    ] as any)

    await refreshDaysMovedByTimezone('user-1', 'UTC', 'Europe/Berlin')

    expect(nutritionRepository.markAnalysisOutdated).not.toHaveBeenCalled()
    expect(refreshStoredFuelingPlans).not.toHaveBeenCalled()
  })
})
