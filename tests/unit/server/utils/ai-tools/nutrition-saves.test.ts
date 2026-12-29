import { describe, expect, it, vi, beforeEach } from 'vitest'
import { nutritionTools } from '../../../../../server/utils/ai-tools/nutrition'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { CONCURRENT_UPDATE_CONFLICT } from '../../../../../server/utils/repositories/nutritionRepository'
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
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { recloseDays: vi.fn() }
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
    expect(metabolicService.recloseDays).not.toHaveBeenCalled()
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
  ['[Sport] Ripe banana', 'the ripe banana']
])('matches %s by ID despite presentation differences', async (name, item_name) => {
  read.mockResolvedValueOnce({ id: 'day', breakfast: [{ ...oats, name }] })
  await tools.delete_nutrition_item.execute!(
    { ...breakfast, item_id: 'oats', item_name },
    {} as any
  )
  expect(save).toHaveBeenCalledTimes(1)
})
it.each([
  ['Banana', 'ripe banana'],
  ['Milk chocolate', 'Milk'],
  ['Rice cake', 'Rice'],
  ['Veggie burger', 'Egg'],
  ['Steak', 'Tea']
])('keeps %s when the approved name was %s', async (name, item_name) => {
  read.mockResolvedValueOnce({ id: 'day', breakfast: [{ ...oats, name }] })
  const result = await tools.delete_nutrition_item.execute!(
    { ...breakfast, item_id: 'oats', item_name },
    {} as any
  )
  expect(isWriteRefusal(result)).toBe(true)
  expect(result).toMatchObject({ message: expect.stringContaining(name) })
  expect(save).not.toHaveBeenCalled()
})

it.each([0, 495, 500, 504])('accepts %i ml for an identified 500 ml bottle', async (volume_ml) => {
  read.mockResolvedValueOnce({
    id: 'day',
    waterMl: 500,
    snacks: [{ id: 'bottle', entryType: 'HYDRATION', water_ml: 500 }]
  })
  await tools.delete_hydration.execute!({ date, item_id: 'bottle', volume_ml }, {} as any)
  expect(save).toHaveBeenCalledTimes(1)
})

it.each([
  [500, 473],
  [500, 450],
  [500, 505],
  [550, 500]
])('keeps a %i ml drink after approval for %i ml', async (stored, volume_ml) => {
  read.mockResolvedValueOnce({
    id: 'day',
    waterMl: stored,
    snacks: [{ id: 'bottle', name: 'Water', entryType: 'HYDRATION', water_ml: stored }]
  })
  const result = await tools.delete_hydration.execute!(
    { date, item_id: 'bottle', volume_ml },
    {} as any
  )
  expect(isWriteRefusal(result)).toBe(true)
  expect(result).toMatchObject({ message: expect.stringContaining(String(stored) + ' ml') })
  expect(save).not.toHaveBeenCalled()
})

it('rejects negative volume before looking up an identified drink', async () => {
  const args = { date, item_id: 'bottle', volume_ml: -1 }
  const result = await tools.delete_hydration.execute!(args, {} as any)
  expect(result).toMatchObject({ success: false, message: expect.stringContaining('volume_ml') })
  expect(read).not.toHaveBeenCalled()
  expect((tools.delete_hydration.inputSchema as any).safeParse(args).success).toBe(false)
})

describe('plain water stored without the mark of a drink', () => {
  const water = { id: 'w', name: 'Water', water_ml: 500, calories: 0 }
  const bar = { id: 'bar', name: 'Cereal bar', calories: 200 }
  const coconut = { id: 'c', name: 'Coconut water', water_ml: 300, calories: 60 }

  it('stays when the snacks are cleared', async () => {
    read.mockResolvedValue({ id: 'day', snacks: [water, coconut, bar], calories: 260 })

    await tools.delete_nutrition_item.execute!({ date, meal_type: 'snacks' }, {} as any)

    expect(save.mock.calls[0]![2].snacks).toEqual([water])
  })

  it.each([
    ['Water (500 ml)', true],
    ['Water (with syrup)', false]
  ])('%s without values is only water when nothing else is named: %s', async (name, isKept) => {
    const drink = { ...water, name }
    read.mockResolvedValue({ id: 'day', snacks: [drink, bar], calories: 200 })

    await tools.delete_nutrition_item.execute!({ date, meal_type: 'snacks' }, {} as any)

    expect(save.mock.calls[0]![2].snacks).toEqual(isKept ? [drink] : [])
  })

  it('goes when the hydration is cleared', async () => {
    read.mockResolvedValue({
      id: 'day',
      snacks: [water, coconut],
      calories: 60,
      waterMl: 800
    })

    await tools.delete_hydration.execute!({ date }, {} as any)

    expect(save.mock.calls[0]![2]).toMatchObject({ snacks: [coconut], waterMl: 300 })
  })
})

it.each([
  ['Plantain', '[Sport] Plantain'],
  ['[Snacks] Plantain', '[Snacks] Plantain']
])('keeps the custom slot of a food renamed to %s', async (name, stored) => {
  read.mockResolvedValue({
    id: 'day',
    snacks: [{ ...oats, id: 'banana', name: '[Sport] Banana' }]
  })
  await tools.patch_nutrition_items.execute!(
    { date, meal_type: 'snacks', updates: [{ item_id: 'banana', name }] },
    {} as any
  )
  expect(save.mock.calls[0]![2].snacks[0].name).toBe(stored)
})

it('closes the day of the changed food again (CW-1588)', async () => {
  await tools.log_nutrition_meal.execute!({ ...breakfast, items: [oats] }, {} as any)
  expect(metabolicService.recloseDays).toHaveBeenCalledExactlyOnceWith('runner', [
    new Date(`${date}T00:00:00Z`)
  ])
})

it('saves every meal when the model logs several of one day at once', async () => {
  let day: any = { id: 'day', updatedAt: 0, breakfast: [], calories: 0 }
  read.mockImplementation(async () => structuredClone(day))
  save.mockImplementation(async (_id: string, version: number, data: any) => {
    await new Promise((resolve) => setTimeout(resolve, 1))
    if (version !== day.updatedAt) return CONCURRENT_UPDATE_CONFLICT as any
    day = { ...day, ...data, updatedAt: version + 1 }
    return structuredClone(day)
  })

  const results = await Promise.all(
    ['A', 'B', 'C', 'D', 'E', 'F'].map((name) =>
      tools.log_nutrition_meal.execute!(
        { ...breakfast, items: [{ ...oats, id: undefined, name }] } as any,
        {} as any
      )
    )
  )

  expect(results.filter(isWriteRefusal)).toEqual([])
  expect(day.breakfast.map((item: any) => item.name).sort()).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
  save.mockImplementation(async (id: any, version: any, data: any) => ({ id, ...data }))
})
