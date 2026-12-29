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

  it('leaves locked and planned days, and estimates at most a month', async () => {
    const goals = { caloriesGoal: 2000, proteinGoal: 120, carbsGoal: 180, fatGoal: 80 }
    const locked = day('2026-12-25', { ...goals, isManualLock: true })
    const planned = day('2026-12-24', { carbsGoal: 180, fuelingPlan: { windows: [{}] } })
    const old = day('2025-01-01')
    const result = await withEstimatedTargets('user-1', [day('2026-12-26'), locked, planned, old])

    expect(result.slice(1)).toEqual([locked, planned, old])
    expect(calculateFuelingPlansForRange).toHaveBeenCalledOnce()
    expect(calculateFuelingPlansForRange.mock.calls[0]![1]).toEqual(new Date('2026-12-26'))
  })

  it('does not trust the goals of an import without a plan, like the page of the day (CW-1602)', async () => {
    const [result] = await withEstimatedTargets('user-1', [day('2026-12-26', { carbsGoal: 200 })])
    expect(result).toMatchObject({ carbsGoal: 300, fuelingPlan: plan })
  })

  it('keeps the goals of a locked day and adds the ones it lacks (CW-1602)', async () => {
    const locked = day('2026-12-26', { carbsGoal: 180, isManualLock: true })
    const [result] = await withEstimatedTargets('user-1', [locked])
    expect(result).toMatchObject({ carbsGoal: 180, caloriesGoal: 2500, proteinGoal: 140 })
  })

  it('estimates nothing without nutrition tracking', async () => {
    findUnique.mockResolvedValue({ nutritionTrackingEnabled: false })
    const days = [day('2026-12-26')]

    await expect(withEstimatedTargets('user-1', days)).resolves.toBe(days)
    expect(calculateFuelingPlansForRange).not.toHaveBeenCalled()
  })
})
