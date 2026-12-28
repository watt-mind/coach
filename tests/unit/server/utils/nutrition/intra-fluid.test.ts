import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getIntraWorkoutFluidStatus } from '../../../../../server/utils/nutrition/intra-fluid'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: vi.fn() }
}))

const ride = {
  type: 'INTRA_WORKOUT',
  startTime: '2026-02-13T21:00:00.000Z',
  endTime: '2026-02-14T02:00:00.000Z',
  targetFluid: 4000
}
const drink = (water_ml: number, logged_at: string) => ({
  name: 'Water',
  entryType: 'HYDRATION',
  water_ml,
  logged_at
})
const statusAt = (until: string, snacks: any[]) =>
  getIntraWorkoutFluidStatus(
    'user-1',
    { date: new Date('2026-02-14T00:00:00Z'), nutrition: { snacks } },
    new Date(until),
    'UTC'
  )

describe('getIntraWorkoutFluidStatus', () => {
  beforeEach(() => {
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockImplementation((async (
      _: string,
      date: Date
    ) => ({
      plan: { windows: date.toISOString().startsWith('2026-02-13') ? [ride] : [] }
    })) as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      snacks: [drink(1000, '2026-02-13T20:00:00Z'), drink(700, '2026-02-13T22:00:00Z')]
    } as any)
  })

  it('follows a ride through midnight, with the drinks of both days', async () => {
    const drinks = [drink(500, '2026-02-14T00:30:00Z')]
    expect(await statusAt('2026-02-14T00:30:00Z', drinks)).toEqual({
      targetByNowMl: 2800,
      loggedMl: 1200,
      completionPercent: 43
    })
  })

  it('has none after the ride', async () => {
    expect(await statusAt('2026-02-14T03:00:00Z', [])).toBeNull()
  })
})
