import { beforeEach, describe, expect, it, vi } from 'vitest'
import { withEstimatedTargets } from '../../../../../server/utils/nutrition/missing-targets'

const { findUnique, calculateFuelingPlansForRange } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  calculateFuelingPlansForRange: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({ prisma: { user: { findUnique } } }))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlansForRange }
}))

const day = (date: string, extra: Record<string, unknown> = {}) => ({
  date: new Date(`${date}T00:00:00Z`),
  fuelingPlan: null,
  caloriesGoal: null,
  proteinGoal: null,
  carbsGoal: null,
  fatGoal: null,
  waterMl: 500,
  ...extra
})

const plan = { dailyTotals: { calories: 2500, protein: 140, carbs: 300, fat: 70, fluid: 2800 } }

describe('targets of a day without them', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ nutritionTrackingEnabled: true })
    calculateFuelingPlansForRange.mockResolvedValue(new Map([['2026-12-26', { plan }]]))
  })

  it('answers with estimated targets without storing them', async () => {
    const [result] = await withEstimatedTargets('user-1', [day('2026-12-26')])

    expect(result).toMatchObject({
      waterMl: 500,
      caloriesGoal: 2500,
      proteinGoal: 140,
      carbsGoal: 300,
      fatGoal: 70,
      fuelingPlan: plan
    })
    expect(calculateFuelingPlansForRange.mock.calls[0]![3]).toEqual({ persist: false })
  })

  it('leaves days with stored targets, and estimates at most a month', async () => {
    const imported = day('2026-12-25', { caloriesGoal: 1800 })
    const old = day('2025-01-01')
    const result = await withEstimatedTargets('user-1', [day('2026-12-26'), imported, old])

    expect(result[1]).toBe(imported)
    expect(result[2]).toBe(old)
    expect(calculateFuelingPlansForRange.mock.calls[0]![1]).toEqual(new Date('2026-12-26'))
  })

  it('estimates nothing without nutrition tracking', async () => {
    findUnique.mockResolvedValue({ nutritionTrackingEnabled: false })
    const days = [day('2026-12-26')]

    await expect(withEstimatedTargets('user-1', days)).resolves.toBe(days)
    expect(calculateFuelingPlansForRange).not.toHaveBeenCalled()
  })
})
