import { describe, expect, it, vi, beforeEach } from 'vitest'
import { nutritionTools } from '../../../../../server/utils/ai-tools/nutrition'
import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
const { read, save } = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(async (id, version, data) => ({ id, ...data }))
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { auditLog: { create: vi.fn() } } }))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol(),
  nutritionRepository: { getByDate: read, updateWithVersionCheck: save }
}))
vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: async () => ({ mealPattern: null })
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileAfterChange: vi.fn() }
}))

const tools = nutritionTools('runner', 'America/Denver', { aiRequireToolApproval: true } as any)
const date = '2026-03-08'
const oats = {
  id: 'oats',
  name: 'Oats',
  amount: 100,
  unit: 'g',
  calories: 380,
  protein: 12,
  carbs: 64,
  fat: 7
}
const breakfast = { date, meal_type: 'breakfast' as const }

beforeEach(() => {
  vi.clearAllMocks()
  read.mockResolvedValue({ id: 'day', breakfast: [oats], calories: 380 })
})

describe('nutrition changes from chat', () => {
  it('refuses the whole meal when one food exceeds the editor limit', async () => {
    const result = await tools.log_nutrition_meal.execute!(
      {
        ...breakfast,
        items: [
          { ...oats, name: 'Milk' },
          { ...oats, calories: 38000 }
        ]
      },
      {} as any
    )
    expect(isWriteRefusal(result)).toBe(true)
    expect(result).toMatchObject({
      message: expect.stringMatching(/Oats.*20,000.*nothing was saved/i)
    })
    expect(save).not.toHaveBeenCalled()
  })
  it('checks the day total even when each item fits', async () => {
    const result = await tools.log_nutrition_meal.execute!(
      { ...breakfast, items: Array(3).fill({ ...oats, calories: 18000 }) },
      {} as any
    )
    expect(result).toMatchObject({
      success: false,
      message: expect.stringMatching(/Oats.*50,000.*nothing was saved/i)
    })
    expect(save).not.toHaveBeenCalled()
  })
  it('checks the final scaled portion before saving a patch', async () => {
    const result = await tools.patch_nutrition_items.execute!(
      { ...breakfast, updates: [{ item_id: oats.id, amount: 10000 }] },
      {} as any
    )
    expect(isWriteRefusal(result)).toBe(true)
    expect(result).toMatchObject({ message: expect.stringMatching(/Oats.*nothing was saved/i) })
    expect(save).not.toHaveBeenCalled()
  })
})

it('keeps the replacement when a food changed name while deletion awaited approval', async () => {
  const result = await tools.delete_nutrition_item.execute!(
    { ...breakfast, item_id: 'oats', item_name: 'Toast' },
    {} as any
  )
  expect(isWriteRefusal(result)).toBe(true)
  expect(result).toMatchObject({
    message: expect.stringMatching(/Oats.*nothing was deleted.*get_nutrition_log/i)
  })
  expect(save).not.toHaveBeenCalled()
})

it('keeps the drink when its volume changed after the deletion request', async () => {
  read.mockResolvedValueOnce({
    id: 'day',
    snacks: [{ id: 'bottle', name: 'Water', entryType: 'HYDRATION', water_ml: 750 }],
    waterMl: 750
  })
  const result = await tools.delete_hydration.execute!(
    { date, item_id: 'bottle', volume_ml: 250 },
    {} as any
  )
  expect(isWriteRefusal(result)).toBe(true)
  expect(result).toMatchObject({
    message: expect.stringMatching(/750 ml.*nothing was deleted.*get_nutrition_log/i)
  })
  expect(save).not.toHaveBeenCalled()
})

it.each([
  ['[Sport] Banana', 'the banana'],
  ['Piña  colada', '  piña COLADA '],
  ['Banana', 'ripe banana']
])('matches %s by ID despite presentation differences', async (name, item_name) => {
  read.mockResolvedValueOnce({ id: 'day', breakfast: [{ ...oats, name }] })
  await tools.delete_nutrition_item.execute!(
    { ...breakfast, item_id: 'oats', item_name },
    {} as any
  )
  expect(save).toHaveBeenCalledTimes(1)
})
it.each([473, 0, 500, 450])(
  'accepts a drink estimate of %i for a 500 ml bottle',
  async (volume_ml) => {
    read.mockResolvedValueOnce({
      id: 'day',
      waterMl: 500,
      snacks: [{ id: 'bottle', entryType: 'HYDRATION', water_ml: 500 }]
    })
    await tools.delete_hydration.execute!({ date, item_id: 'bottle', volume_ml }, {} as any)
    expect(save).toHaveBeenCalledTimes(1)
  }
)
