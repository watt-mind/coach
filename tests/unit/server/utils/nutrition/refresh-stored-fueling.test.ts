import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  refreshStoredFuelingPlans,
  upcomingFuelingDays
} from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: vi.fn() }
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => true)
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const day = (key: string) => new Date(`${key}T00:00:00Z`)

describe('refreshStoredFuelingPlans', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-21T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('refreshes stored, unlocked, affected days from today on and survives a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { date: day('2026-07-21'), isManualLock: false },
      { date: day('2026-07-22'), isManualLock: true },
      { date: day('2026-07-23'), isManualLock: false },
      { date: day('2026-07-24'), isManualLock: false }
    ] as any)
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockRejectedValueOnce(new Error('boom'))

    await expect(
      refreshStoredFuelingPlans(
        'user-1',
        // 07-20 is past, 07-25 has no row, 07-23 is not affected
        ['2026-07-20', '2026-07-21', '2026-07-22', '2026-07-24', '2026-07-25'].map(day),
        'Test'
      )
    ).resolves.toBeUndefined()

    expect(
      vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls.map((call) => call[1])
    ).toEqual([day('2026-07-21'), day('2026-07-24')])
  })
})

describe('upcomingFuelingDays', () => {
  it('covers two weeks from today, across a month end', () => {
    const days = upcomingFuelingDays(day('2026-07-21'))

    expect(days).toHaveLength(14)
    expect([days[0], days[13]]).toEqual([day('2026-07-21'), day('2026-08-03')])
    expect(upcomingFuelingDays(day('2026-07-21'), 1)).toEqual(days.slice(1))
  })
})
