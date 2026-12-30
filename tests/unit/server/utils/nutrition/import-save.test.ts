import { beforeEach, describe, expect, it, vi } from 'vitest'

import { saveImportedNutritionDay } from '../../../../../server/utils/nutrition/import-save'

const { getByDate, save, CONFLICT } = vi.hoisted(() => ({
  getByDate: vi.fn(),
  save: vi.fn(),
  CONFLICT: Symbol('conflict')
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: CONFLICT,
  nutritionRepository: { getByDate, saveWithVersionCheck: save }
}))

const date = new Date('2026-07-21T00:00:00Z')
const incoming = {
  userId: 'u1',
  date,
  caloriesGoal: 1800,
  proteinGoal: null,
  sourcePrecedence: 'yazio'
}
const run = (merge = (_existing: any) => ({ ...incoming })) =>
  saveImportedNutritionDay('u1', date, merge)

describe('saveImportedNutritionDay', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    save.mockResolvedValue({ id: 'n1' })
  })

  it('merges again into the day as it is after a concurrent write', async () => {
    getByDate.mockResolvedValueOnce({ snacks: [] }).mockResolvedValueOnce({ snacks: ['apple'] })
    save.mockResolvedValueOnce(CONFLICT)

    await run((existing) => ({ ...incoming, snacks: existing.snacks }))

    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]![3]).toMatchObject({ snacks: ['apple'] })
  })

  it('keeps which uploads with a request ID the day already holds', async () => {
    const appliedUploads = [`key@${Math.floor(Date.now() / 60_000).toString(36)}`]
    getByDate.mockResolvedValue({ rawJson: { summary: { old: 1 }, appliedUploads } })
    await run(() => ({ ...incoming, rawJson: { summary: {} } }) as any)
    expect(save.mock.calls[0]![3].rawJson).toEqual({ summary: {}, appliedUploads })
  })

  it('keeps which entries were deleted (CW-1602)', async () => {
    getByDate.mockResolvedValue({ rawJson: { deletedEntries: ['x'] } })
    await run(() => ({ ...incoming, rawJson: { summary: {} } }) as any)
    expect(save.mock.calls[0]![3].rawJson).toEqual({ summary: {}, deletedEntries: ['x'] })
  })

  it('gives up after a few conflicts', async () => {
    getByDate.mockResolvedValue({})
    save.mockResolvedValue(CONFLICT)

    await expect(run()).rejects.toThrow()
    expect(save).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['a locked day', { isManualLock: true, caloriesGoal: 2500, fuelingPlan: null }, 2500],
    [
      "a fueling plan's",
      { fuelingPlan: { dailyTotals: { calories: 2700 } }, caloriesGoal: 2000 },
      2700
    ]
  ])('keeps the goals of %s', async (_name, existing, calories) => {
    getByDate.mockResolvedValue({ ...existing, sourcePrecedence: 'MANUAL' })

    await run()

    expect(save.mock.calls[0]![3]).toMatchObject({ caloriesGoal: calories })
  })

  it('keeps a stored goal that the provider does not have', async () => {
    getByDate.mockResolvedValue({ proteinGoal: 150, caloriesGoal: 2000 })

    await run()

    expect(save.mock.calls[0]![3]).toMatchObject({ caloriesGoal: 1800, proteinGoal: 150 })
  })
})
