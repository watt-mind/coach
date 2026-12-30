import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
import { deletedEntries, withDeletions } from '../../../../../server/utils/nutrition/synced-day'
import {
  assumedMealWater,
  recalculateNutritionTotals,
  dayTotals,
  itemKcal,
  recalculateTotalsAfterItemChange,
  withStatedAmounts
} from '../../../../../server/utils/nutrition/totals'
import {
  mergeYazioNutritionWithExisting,
  normalizeYazioData
} from '../../../../../server/utils/yazio'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol('conflict'),
  nutritionRepository: { getByDate: vi.fn(), getForUser: vi.fn(), saveWithVersionCheck: vi.fn() }
}))
const { countKeys } = vi.hoisted(() => ({ countKeys: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { apiKey: { count: countKeys } } }))
vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({ mealPattern: [] }))
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: vi.fn(), recloseDays: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileLoggedMealsForDate: vi.fn() }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.stubGlobal('formatUserTime', () => '12:00')
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.stubGlobal('readBody', async (event: any) => event.body)

const NOTE = { total: 400, food: 500 }
const DAY = '2026-07-21'
const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks']

let day: any = null

beforeEach(() => {
  day = null
  countKeys.mockReset().mockResolvedValue(0)
  vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => day)
  vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
    (async (...args: any[]) => (day = { ...day, ...args[3] })) as any
  )
})

type Step = () => unknown

const post = async (context: object, body: object) => {
  const handler = (await import('../../../../../server/api/nutrition/index.post')).default as any
  await handler({ context, body: { date: DAY, ...body } })
}
const upload = (app: string, body: object) => post({ authType: 'oauth', oauthAppId: app }, body)
/** Saves meals as the item endpoint and the chat tools do. */
const change = (meals: Record<string, any[]>) => {
  day = {
    ...day,
    ...meals,
    ...recalculateTotalsAfterItemChange(day ?? {}, meals),
    ...withDeletions(day ?? {}, meals)
  }
}
const log =
  (id: string, calories: number): Step =>
  () =>
    change({ breakfast: [...(day?.breakfast ?? []), { id, name: id, calories, source: 'manual' }] })
const mealOf = (name: string) =>
  MEALS.find((meal) => day?.[meal]?.some((item: any) => item.name === name))!
const edit =
  (name: string, values: object): Step =>
  () => {
    const meal = mealOf(name)
    change({
      [meal]: day[meal].map((item: any) =>
        item.name === name ? applyItemEdit(item, values) : item
      )
    })
  }
const remove =
  (name: string): Step =>
  () => {
    const meal = mealOf(name)
    change({ [meal]: day[meal].filter((item: any) => item.name !== name) })
  }
const sync =
  (foods: Record<string, number>, reported?: number): Step =>
  () => {
    const synced = normalizeYazioData(
      reported ? { meals: { dinner: { nutrients: { 'energy.energy': reported } } } } : {},
      {
        products: [],
        recipe_portions: [],
        simple_products: Object.entries(foods).map(([name, kcal]) => ({
          id: name,
          name,
          date: `${DAY} 12:00:00`,
          type: 'simple_product',
          daytime: 'dinner' as const,
          nutrients: { 'energy.energy': kcal }
        }))
      },
      'user-1',
      DAY
    )
    // As `saveImportedNutritionDay` stores it
    const deleted = deletedEntries(day?.rawJson)
    day = mergeYazioNutritionWithExisting(synced, day)
    if (deleted.length) day.rawJson = { ...day.rawJson, deletedEntries: deleted }
  }

const rice = (calories?: number): Step => {
  const item = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Rice',
    calories: 500,
    meal: 'LUNCH',
    logged_at: `${DAY}T12:00:00Z`
  }
  return () => upload('diary', { items: [item], ...(calories === undefined ? {} : { calories }) })
}
const total =
  (calories: number, app = 'scale'): Step =>
  () =>
    upload(app, { calories })

const replace =
  (name: string, by: object): Step =>
  () => {
    const meal = mealOf(name)
    change({
      [meal]: day[meal].map((item: any) =>
        item.name === name ? applyItemEdit(item, by, { replaced: true }) : item
      )
    })
  }
const replaceSoup = replace('Soup', { name: 'Stew', calories: 500 })

/** Food without a total, and without an ID of its own. */
const snack =
  (calories: number, app = 'diary', totals = {}): Step =>
  () =>
    upload(app, {
      items: [{ name: 'Snack', calories, meal: 'SNACK', logged_at: `${DAY}T16:00:00Z` }],
      ...totals
    })

const later = { logged_at: `${DAY}T13:00:00Z` }

function orders<T>(steps: T[]): T[][] {
  if (steps.length < 2) return [steps]
  return steps.flatMap((step, i) =>
    orders([...steps.slice(0, i), ...steps.slice(i + 1)]).map((rest) => [step, ...rest])
  )
}

describe('the total of a day follows from its foods and what apps stated (CW-1596)', () => {
  // `first` runs in the given order, and then `any` in every order
  it.each<[string, { first?: Step[]; any: Step[]; total: number }]>([
    ['corrects the food of the app only', { any: [log('oats', 400), rice(450)], total: 850 }],
    ['adds synced food', { any: [rice(450), sync({ Soup: 200 })], total: 650 }],
    [
      'adds all other food to a higher total of the app too',
      { any: [log('oats', 400), rice(600), sync({ Soup: 200 })], total: 1200 }
    ],
    [
      'keeps it when only a time changes',
      { first: [log('oats', 400), rice(450)], any: [edit('Rice', later), rice(450)], total: 850 }
    ],
    [
      'takes the correction away with its food',
      {
        first: [rice(450)],
        any: [log('oats', 400), remove('Rice'), sync({ Soup: 200 })],
        total: 600
      }
    ],
    [
      'counts synced food within a total without foods',
      {
        any: [total(1000), sync({ Soup: 600 }), sync({ Soup: 600 })],
        total: 1000
      }
    ],
    [
      'keeps that total when synced food is corrected',
      {
        first: [total(1000), sync({ Soup: 600 })],
        any: [edit('Soup', { calories: 500 }), sync({ Soup: 600 }), log('oats', 100)],
        total: 1100
      }
    ],
    [
      'counts more synced food than that total',
      {
        first: [total(1000), sync({ Soup: 600 })],
        any: [sync({ Soup: 600, Stew: 700 }), log('oats', 100)],
        total: 1400
      }
    ],
    [
      'does not lower other food by a total without foods',
      {
        first: [log('oats', 400), total(300)],
        any: [log('apple', 100), edit('oats', later)],
        total: 500
      }
    ],
    [
      'counts food logged between two totals of the same app on top of both',
      { first: [total(500), log('oats', 300)], any: [total(900)], total: 1200 }
    ],
    [
      'keeps that food when the total of the app goes down',
      { first: [total(500), log('oats', 300), total(900)], any: [total(400)], total: 700 }
    ],
    [
      'still counts food from before the first total within it',
      { first: [log('oats', 300), total(500), total(900)], any: [log('apple', 100)], total: 1000 }
    ],
    [
      'does not take food that was deleted since away from the next total',
      { first: [log('oats', 300), total(500), remove('oats')], any: [total(900)], total: 900 }
    ],
    [
      'counts food put in the place of a synced one within a total without foods',
      { first: [total(1000), sync({ Soup: 600 })], any: [replaceSoup], total: 1000 }
    ],
    [
      'keeps the statements of two apps apart',
      {
        first: [total(1000), rice(450)],
        any: [sync({ Soup: 200 }), edit('Rice', later), log('oats', 400)],
        total: 1850
      }
    ],
    [
      'replaces what the same app stated before',
      {
        first: [total(1000, 'diary'), rice(450)],
        any: [sync({ Soup: 200 }), log('oats', 400)],
        total: 1050
      }
    ],
    [
      'keeps an edit when the app sends the same again (CW-1602)',
      {
        first: [rice(500), edit('Rice', { calories: 650 })],
        any: [rice(500), rice(500), log('oats', 100)],
        total: 750
      }
    ],
    [
      'keeps an edit when the app sends its total alone',
      {
        first: [rice(450), edit('Rice', { calories: 650 })],
        any: [total(450, 'diary'), log('oats', 100)],
        total: 700
      }
    ],
    [
      'keeps an edit of a food without an ID',
      {
        first: [snack(500, 'diary', { calories: 500 }), edit('Snack', { calories: 650 })],
        any: [snack(500, 'diary', { calories: 500 }), total(500, 'diary')],
        total: 650
      }
    ],
    [
      'takes the correction away with a food that the athlete replaced',
      {
        first: [rice(450), replace('Rice', { name: 'Stew', calories: 300 })],
        any: [rice(450), total(450, 'diary'), log('oats', 100)],
        total: 400
      }
    ],
    [
      'does not correct later food of the app by a total for food that is gone (CW-1602)',
      { first: [rice(400), remove('Rice')], any: [snack(300)], total: 300 }
    ],
    [
      'nor food that came after the total, once the first is gone',
      { first: [rice(400), snack(300)], any: [remove('Rice'), log('oats', 100)], total: 400 }
    ],
    [
      'counts the highest of the totals of several apps (CW-1602)',
      { any: [total(1000, 'one'), total(600, 'two'), total(800, 'three')], total: 1000 }
    ],
    [
      'lowers only the total of the app that sends a new one',
      { first: [total(1000, 'one'), total(600, 'two')], any: [total(500, 'one')], total: 600 }
    ],
    [
      'keeps a total when food from before it is deleted (CW-1602)',
      {
        first: [log('oats', 300), total(500), log('apple', 100)],
        any: [remove('oats')],
        total: 600
      }
    ],
    [
      'and still adds the later food to the next total',
      {
        first: [log('oats', 300), total(500), log('apple', 100)],
        any: [remove('oats'), total(900)],
        total: 1000
      }
    ]
  ])('%s', async (_, { first = [], any, total: expected }) => {
    for (const order of orders(any)) {
      day = null
      for (const step of [...first, ...order]) await step()
      expect(day.calories).toBe(expected)
      // The foods of a simulated day add up to no more than its total
      const simulated = recalculateNutritionTotals(withStatedAmounts(day)).calories
      expect(simulated).toBeLessThanOrEqual(expected + 0.01)
      // Saving any food again, or syncing again, changes nothing
      change({})
      expect(day.calories).toBe(expected)
    }
  })

  it('keeps what Yazio reports for a product that could not be looked up', async () => {
    const product = { id: 'p', product_id: 'x', amount: 1, unresolved_product: true }
    const synced = () => {
      const meal = { nutrients: { 'energy.energy': 600 } }
      const known = { ...product, id: 'k', product_id: 'y', unresolved_product: undefined }
      return normalizeYazioData(
        { meals: { lunch: meal, dinner: { nutrients: { 'energy.energy': 200 } } } },
        {
          products: [
            { ...product, daytime: 'lunch', date: DAY },
            { ...known, daytime: 'dinner', date: DAY, product_nutrients: { 'energy.energy': 150 } }
          ] as any,
          recipe_portions: [],
          simple_products: []
        },
        'user-1',
        DAY
      )
    }
    day = mergeYazioNutritionWithExisting(synced(), null)
    expect(day.calories).toBe(800)
    await rice(450)()
    expect(day.calories).toBe(1250)
    day = mergeYazioNutritionWithExisting(synced(), day)
    expect(day.calories).toBe(1250)
    log('oats', 400)()
    expect(day.calories).toBe(1650)
  })

  it('adds food of the day to stated water, and keeps it through a sync', async () => {
    await upload('scale', { waterMl: 2000 })
    log('oats', 400)()
    expect(day.waterMl).toBe(2400)
    sync({ Soup: 200 })()
    expect(day.waterMl).toBe(2400)
  })

  it('counts no water where two apps state none for the same meal (CW-1602)', async () => {
    await rice()()
    const soup = { name: 'Soup', calories: 200, meal: 'LUNCH', logged_at: `${DAY}T12:00:00Z` }
    await upload('diary', { waterMl: 0 })
    await upload('other', { items: [soup], waterMl: 0 })
    expect(day.waterMl).toBe(0)
    change({})
    expect(day.waterMl).toBe(0)
    remove('Soup')()
    expect(day.waterMl).toBe(0)
    remove('Rice')()
    log('oats', 100)()
    expect(day.waterMl).toBe(400)
  })

  it('keeps stated water when a food from before it is deleted', async () => {
    log('oats', 300)()
    await upload('scale', { waterMl: 2000 })
    log('apple', 100)()
    expect(day.waterMl).toBe(2000)
    remove('oats')()
    expect(day.waterMl).toBe(2000)
  })

  it('counts a total without foods as the least of the day also after a glass of water', async () => {
    log('oats', 300)()
    const glass = { id: 'w', name: 'Water', water_ml: 250, entryType: 'HYDRATION' }
    change({ snacks: [{ ...glass, source: 'oauth:phone' }] })
    await upload('phone', { calories: 1000 })
    expect(day.calories).toBe(1000)
    remove('Water')()
    expect(day.calories).toBe(1000)
  })

  it('reads the first form of the notes', async () => {
    const food = { id: 'r', name: 'Rice', calories: 500, source: 'oauth:diary' }
    const statedTotals = {
      apps: { diary: {}, 'oauth:diary': { calories: { total: 450, food: 500 } } },
      day: {
        calories: { total: 1000, food: 400, source: 'oauth:scale' },
        waterMl: { total: 2000, food: 400, source: 'oauth:scale' }
      }
    }
    const oats = { id: 'o', name: 'oats', calories: 400, source: 'manual' }
    day = { calories: 1450, waterMl: 2400, rawJson: { statedTotals } }
    Object.assign(day, { lunch: [food], breakfast: [oats] })
    log('apple', 100)()
    expect(day).toMatchObject({ calories: 1550, waterMl: 2400 })
    await total(1200)()
    expect(day.calories).toBe(1750)
    await total(600, 'other')()
    expect(day.calories).toBe(1750)
    expect(day.rawJson.statedTotals).not.toHaveProperty('day')
  })

  it('stores the same totals for the same day of Yazio, sync after sync (CW-1602)', async () => {
    const synced = (foods = true) =>
      normalizeYazioData(
        { meals: { lunch: { nutrients: { 'energy.energy': 600, 'nutrient.carb': 80 } } } },
        {
          products: foods
            ? ([
                {
                  id: 'k',
                  product_id: 'y',
                  product_name: 'Soup',
                  amount: 1,
                  daytime: 'lunch',
                  date: DAY,
                  product_nutrients: { 'energy.energy': 500, 'nutrient.carb': 80 }
                }
              ] as any)
            : [],
          recipe_portions: [],
          simple_products: []
        },
        'user-1',
        DAY
      )
    for (const foods of [true, false]) {
      day = mergeYazioNutritionWithExisting(synced(foods), null)
      expect(day).toMatchObject({ calories: 600, carbs: 80 })
      day = mergeYazioNutritionWithExisting(synced(foods), day)
      expect(day).toMatchObject({ calories: 600, carbs: 80 })
    }
    day = mergeYazioNutritionWithExisting(synced(), null)
    await rice(450)()
    expect(day.calories).toBe(1050)
    day = mergeYazioNutritionWithExisting(synced(), day)
    expect(day.calories).toBe(1050)
    edit('Soup', { calories: 400 })()
    expect(day.calories).toBe(950)
    day = mergeYazioNutritionWithExisting(synced(), day)
    expect(day.calories).toBe(950)
    remove('Soup')()
    expect(day.calories).toBe(450)
    day = mergeYazioNutritionWithExisting(synced(), day)
    expect(day.calories).toBe(450)
  })

  it('lets a total that was written since replace the statement', async () => {
    await upload('scale', { waterMl: 2000, calories: 1000 })
    day = { ...day, waterMl: 0 }
    sync({ Soup: 200 })()
    expect(day).toMatchObject({ waterMl: null, calories: 1000 })
  })

  it('leaves a day without notes as it was', () => {
    day = { calories: 1500, lunch: [{ name: 'Rice', calories: 500 }] }
    log('oats', 400)()
    expect(day.calories).toBe(1900)
    expect(day.rawJson).toBeUndefined()
  })
})

describe('the foods of a simulated day (CW-1602)', () => {
  const caloriesIn = (meal: string) =>
    (withStatedAmounts(day) as any)[meal].map((item: any) => Math.round(item.calories))

  it('gives way where the app of the food states less, also after an edit', async () => {
    log('oats', 400)()
    await rice(450)()
    expect([caloriesIn('breakfast'), caloriesIn('lunch')]).toEqual([[400], [450]])
    edit('Rice', { calories: 650 })()
    expect(day.calories).toBe(1000)
    expect([caloriesIn('breakfast'), caloriesIn('lunch')]).toEqual([[400], [600]])
  })

  it('keeps what came after the lower total whole', async () => {
    await rice(400)()
    await snack(300)()
    expect([caloriesIn('lunch'), caloriesIn('snacks')]).toEqual([[400], [300]])
  })

  it.each([
    ['the first form of the notes', { statedTotals: { apps: { a: { calories: NOTE } }, day: {} } }],
    ['the form before', { belowItems: { calories: 100 } }],
    ['no notes', undefined]
  ])('adds up to the total with %s', (_, rawJson) => {
    const item = { id: 'r', name: 'Rice', calories: 500, source: 'a' }
    day = { calories: 400, lunch: [item], rawJson }
    expect(caloriesIn('lunch')).toEqual([400])
  })

  it('leaves food alone where no total is stored', () => {
    for (const calories of [0, null]) {
      day = { calories, lunch: [{ id: 'r', name: 'Rice', calories: 500 }] }
      expect(caloriesIn('lunch')).toEqual([500])
    }
  })

  it('assumes no water for a meal where the app of the food states it', async () => {
    await rice()()
    await upload('diary', { waterMl: 0 })
    log('oats', 100)()
    expect(day.waterMl).toBe(400)
    expect(assumedMealWater(withStatedAmounts(day))).toEqual({ breakfast: 400 })
  })
})

describe('uploads with an API key (CW-1602)', () => {
  const key = (body: object, apiKeyId = 'k1') => post({ authType: 'api_key', apiKeyId }, body)
  const food = { name: 'Rice', calories: 500, meal: 'LUNCH', logged_at: `${DAY}T12:00:00Z` }
  const byHand = { id: 'h', name: 'Lunch', calories: 300, source: 'manual', fluidMl: 0 }
  const names = () => day.lunch.map((item: any) => item.name)

  it('leave food logged by hand and food of other keys, and replace their own', async () => {
    change({ lunch: [byHand] })
    await key({ items: [food] })
    expect(day.calories).toBe(800)
    await key({ items: [{ ...food, name: 'Pasta', calories: 600 }] })
    expect(names()).toEqual(['Lunch', 'Pasta'])
    expect(day.calories).toBe(900)
    await key({ items: [food] }, 'k2')
    expect(names()).toEqual(['Lunch', 'Pasta', 'Rice'])
  })

  it.each([
    ['with the meal named', { ...food, mealChosen: true }],
    ['without a meal', { name: 'Rice', calories: 500, logged_at: food.logged_at }]
  ])('replace what they uploaded before they had a source of their own, %s', async (_, sent) => {
    const former = { ...sent, id: 'u', source: 'manual', absorptionType: 'BALANCED' }
    day = {
      lunch: [byHand, former],
      calories: 700,
      rawJson: {
        statedTotals: { apps: { manual: { calories: { total: 700, food: 800 } } }, day: {} }
      }
    }
    await key({ items: [food] })
    expect(names()).toEqual(['Lunch', 'Rice'])
    expect(day.calories).toBe(800)
    expect(day.lunch[1].source).toBe('api_key:k1')
  })

  it('lower a total of before that a sync has noted in the new form', async () => {
    const note = { total: 1000, food: 0, source: 'manual' }
    day = { calories: 1000, rawJson: { statedTotals: { apps: {}, day: { calories: note } } } }
    sync({ Soup: 200 })()
    expect(day.rawJson.statedTotals.floors).toHaveProperty('manual')
    await key({ calories: 600 })
    expect(day.calories).toBe(600)
  })

  it('correct a food that they uploaded before under its ID', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const former = { ...food, id, source: 'manual', uploadedAs: food, absorptionType: 'BALANCED' }
    day = { lunch: [byHand, former], calories: 800 }
    await key({ items: [{ ...food, id, calories: 450 }] })
    expect(day.calories).toBe(750)
    expect(day.lunch).toHaveLength(2)
  })

  describe('where another key can have uploaded the food of before (CW-1612)', () => {
    const former = { ...food, id: 'u', source: 'manual', absorptionType: 'BALANCED' }
    const pasta = { ...food, name: 'Pasta', calories: 250 }
    beforeEach(() => {
      day = { lunch: [byHand, former], calories: 800, createdAt: new Date(5) }
      countKeys.mockResolvedValue(1)
    })

    it('leave it', async () => {
      await key({ items: [pasta] }, 'k2')
      expect(names()).toEqual(['Lunch', 'Rice', 'Pasta'])
      expect(day.calories).toBe(1050)
      // Only a key that was used since the day was saved can have uploaded its food
      expect(countKeys).toHaveBeenCalledWith({
        where: { userId: 'user-1', id: { not: 'k2' }, lastUsedAt: { gte: new Date(5) } }
      })
    })

    it('take over what they send again, with what was stated for it', async () => {
      day.lunch[1].uploadedAs = food
      day.calories = 700
      const note = { total: 400, food: 500, covers: ['u'] }
      day.rawJson = { statedTotals: { apps: { manual: { calories: note } }, floors: {} } }
      await key({ items: [food, pasta] })
      expect(names()).toEqual(['Lunch', 'Rice', 'Pasta'])
      expect(day.lunch[1].source).toBe('api_key:k1')
      expect(day.calories).toBe(1050)
    })
  })

  it('send requests of the same ID apart, and each only once (CW-1612)', async () => {
    const request = { requestId: 'export-1', items: [food] }
    for (const id of ['k1', 'k2', 'k1', 'k2']) await key(request, id)
    expect(day.calories).toBe(1000)
  })

  it.each([
    [0, 0],
    [1, 500]
  ])('know a request of before, with %i other keys in use (CW-1612)', async (others, calories) => {
    countKeys.mockResolvedValue(others)
    const request = { requestId: 'export-1', items: [food] }
    // As a session still notes it, and as keys did
    await post({}, request)
    change({ lunch: [] })
    day.rawJson = { appliedUploads: day.rawJson.appliedUploads }
    await key(request)
    expect(day.calories).toBe(calories)
  })

  it('replace the food of a meal only, and nothing that was said about the rest (CW-1612)', async () => {
    await key({ items: [food], calories: 450 })
    await key({ items: [{ ...food, name: 'Stew', meal: 'DINNER', calories: 200 }] })
    expect(day.calories).toBe(650)

    day = null
    await key({ calories: 1000 })
    for (let i = 0; i < 2; i++) await key({ items: [{ ...food, calories: 300 }] })
    expect(day.calories).toBe(1300)

    day = null
    sync({ Soup: 750 }, 800)()
    for (let i = 0; i < 2; i++) await key({ items: [{ ...food, calories: 100 }] })
    expect(day.calories).toBe(900)
  })

  it('keep a changed food within the total that included it (CW-1612)', async () => {
    await key({ items: [food] })
    await total(1000)()
    await key({ items: [{ ...food, calories: 520 }] })
    expect(day.calories).toBe(1000)
  })
})

describe('an app and the athlete change the same food (CW-1612)', () => {
  const item = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Rice',
    calories: 500,
    quantity: '100 g',
    meal: 'LUNCH',
    logged_at: `${DAY}T12:00:00Z`
  }

  it('takes the total for a new portion as it is', async () => {
    await upload('diary', { items: [item], calories: 450 })
    const { calories: _none, ...portion } = { ...item, quantity: '200 g' }
    await upload('diary', { items: [portion] })
    await total(950, 'diary')()
    expect(day.calories).toBe(950)
  })

  it('does not bring deleted food back with a late retry', async () => {
    await rice(450)()
    edit('Rice', { calories: 650 })()
    for (let i = 0; i < 2; i++) sync({ Soup: 200 })()
    remove('Rice')()
    for (const again of [rice(), rice(450), total(450, 'diary'), rice(450)]) {
      await again()
      expect(day.calories).toBe(200)
      sync({ Soup: 200 })()
      expect(day.calories).toBe(200)
    }
  })

  it('takes a total without the deleted food as it is', async () => {
    await rice()()
    await snack(200, 'diary', { calories: 700 })()
    remove('Rice')()
    await total(700, 'diary')()
    expect(day.calories).toBe(200)
    await total(190, 'diary')()
    expect(day.calories).toBe(190)
  })

  it('never goes below the total of another app', async () => {
    await rice(450)()
    await total(1000)()
    await snack(20, 'diary', { calories: 470 })()
    expect(day.calories).toBe(1020)
  })

  it('does not correct later food by a total in an older form', async () => {
    const food = { id: 'r', name: 'Rice', calories: 500, source: 'oauth:diary' }
    const statedTotals = { apps: { 'oauth:diary': { calories: { total: 450, food: 500 } } } }
    day = { calories: 450, lunch: [food], rawJson: { statedTotals } }
    remove('Rice')()
    await snack(100)()
    expect(day.calories).toBe(100)
  })

  it('keeps a total in an older form as it was after an edit', async () => {
    const stored = () => {
      const foods = [
        { ...item, id: 'r', source: 'oauth:diary', calories: 200, uploadedValues: item },
        { ...item, id: 's', source: 'oauth:diary', name: 'Stew' }
      ]
      const statedTotals = {
        apps: { 'oauth:diary': { calories: { total: 1500, food: 1000, covers: ['r', 's'] } } },
        floors: {}
      }
      // The app stated 500 more than its foods held, and the athlete made the rice 300 less
      day = { calories: 1200, lunch: foods, rawJson: { statedTotals } }
    }
    stored()
    sync({ Soup: 100 })()
    expect(day.calories).toBe(1300)

    stored()
    edit('Rice', { calories: 100 })()
    const edited = day.calories
    sync({ Soup: 100 })()
    expect(day.calories).toBe(edited + 100)
    sync({ Soup: 300 })()
    expect(day.calories).toBe(edited + 300)
  })

  it('keeps the water that an app states beyond its food when one is deleted', async () => {
    const coffee = { ...item, id: item.id.replace(/^1/, '2'), name: 'Coffee', quantity: '200 ml' }
    const send = () => upload('diary', { items: [item, coffee], waterMl: 1500 })
    await send()
    expect(day.waterMl).toBe(1500)
    remove('Coffee')()
    expect(day.waterMl).toBe(1320)
    await send()
    expect(day.waterMl).toBe(1320)
    remove('Rice')()
    expect(day.waterMl).toBe(1320)
    await upload('diary', { waterMl: 2000 })
    expect(day.waterMl).toBe(1820)
  })

  it.each<[string, { first: Step[]; then: Step[]; total: number }]>([
    ['on top of an earlier floor', { first: [], then: [remove('Rice')], total: 3600 }],
    ['also in another order', { first: [], then: [remove('Rice'), total(300)], total: 3600 }],
    [
      'and within a later one',
      { first: [() => upload('diary', { items: [item], waterMl: 1500 })], then: [], total: 2100 }
    ],
    [
      'also without its food',
      {
        first: [() => upload('diary', { items: [item], waterMl: 1500 }), remove('Rice')],
        then: [log('oats', 100)],
        total: 2500
      }
    ]
  ])('counts the water of a second app %s', async (_, { first, then, total: expected }) => {
    for (const step of first) await step()
    await upload('scale', { waterMl: 2000 })
    if (!first.length) await upload('diary', { items: [item], waterMl: 1500 })
    for (const step of then) await step()
    const before = day.waterMl
    await upload('scale', { waterMl: 2000 })
    expect(day.waterMl).toBe(before)
    await upload('scale', { waterMl: 2100 })
    expect(day.waterMl).toBe(expected)
  })

  it('assumes the water of a meal once beside a total', async () => {
    const drink = { id: 'd', name: 'Water', water_ml: 300, entryType: 'HYDRATION' }
    change({ lunch: [{ ...drink, withMeal: 'lunch', source: 'manual' }] })
    await upload('scale', { waterMl: 2000 })
    change({ lunch: [...day.lunch, { id: 'p', name: 'Pasta', calories: 500, source: 'manual' }] })
    expect(day.waterMl).toBe(2100)
  })
})

describe('food that an app sends without calories (CW-1627)', () => {
  const meal = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Pasta',
    calories: 500,
    logged_at: `${DAY}T12:00:00Z`
  }
  const gel = { ...meal, id: meal.id.replace(/^1/, '2'), name: 'Gel', calories: undefined }
  const simulated = () =>
    MEALS.flatMap((key) => (withStatedAmounts(day) as any)[key] ?? []).reduce(
      (sum, item) => sum + itemKcal(item),
      0
    )

  it.each<[string, object, object, number]>([
    ['counts with its macros', { carbs: 25 }, {}, 600],
    ['counts protein and fat too', { carbs: 10, protein: 5, fat: 2 }, {}, 578],
    ['stays without any where the app says so', { carbs: 25, calories: 0 }, {}, 500],
    ['holds its own calories where the app states them', { carbs: 25, calories: 90 }, {}, 590],
    ['gives way to the total of the app', { carbs: 25 }, { calories: 550 }, 550],
    ['holds none without macros', {}, {}, 500]
  ])('%s', async (_, values, totals, expected) => {
    const body = { items: [meal, { ...gel, ...values }], ...totals }
    for (let i = 0; i < 2; i++) {
      await upload('diary', body)
      expect(day.calories).toBe(expected)
      expect(simulated()).toBeCloseTo(expected)
    }
    day = null
    await post({ authType: 'api_key', apiKeyId: 'k1' }, body)
    expect(day.calories).toBe(expected)
  })

  it('follows a correction of its macros, but not over an edit made here', async () => {
    await upload('diary', { items: [{ ...gel, carbs: 25 }] })
    await upload('diary', { items: [{ ...gel, carbs: 50 }] })
    expect(day.calories).toBe(200)
    edit('Gel', { calories: 180 })()
    await upload('diary', { items: [{ ...gel, carbs: 60 }] })
    expect(day.calories).toBe(180)
    await upload('diary', { items: [{ ...gel, carbs: 60, calories: 230 }] })
    expect(day.calories).toBe(230)
  })

  it('leaves the total of a stored day as it was', async () => {
    const stored = { ...gel, carbs: 25, source: 'oauth:diary' }
    day = { snacks: [{ ...stored, uploadedAs: { ...gel, carbs: 25 } }], calories: 500 }
    await upload('diary', { items: [{ ...gel, carbs: 25 }] })
    expect(day.calories).toBe(500)
    log('oats', 100)()
    expect(day.calories).toBe(600)
  })
})

/**
 * What holds for every day, whatever was done to it:
 * (a) Its total is the sum of what the simulation counts of each food and of what the food provider
 *     reports beyond its foods, unless a floor is higher.
 * (b) It is never below the floor of an app with the food entered after it.
 * (c) The order of operations on different sources does not matter.
 * (d) A repeated request changes nothing, also after edits and deletions.
 * (e) Deleted food and its correction do not come back.
 * (f) An operation on one source leaves what counts of the food of another.
 * (g) The stored total is what the stored notes give, so the next change starts from it.
 */
describe('what holds for every day (CW-1612)', () => {
  const NO_ID = { authType: 'api_key', apiKeyId: 'k1' }
  const NAMES = ['Rice', 'Stew', 'Bread']
  type Op = { source: string; run: Step; isRequest?: boolean; floor?: number; isDelete?: boolean }

  const randomOf = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const itemsIn = (of: any): any[] => MEALS.flatMap((meal) => of?.[meal] ?? [])
  const isOf = (source: string) => (item: any) => item.source === source
  /** The food of a source that the day holds, changed as the athlete does it. */
  const changeFood = (source: string, index: number, to: (item: any) => any[]) => {
    const items = itemsIn(day).filter(isOf(source))
    const chosen = items[index % Math.max(1, items.length)]
    if (!chosen) return
    const meal = MEALS.find((key) => day[key]?.includes(chosen))!
    change({ [meal]: day[meal].flatMap((item: any) => (item === chosen ? to(item) : [item])) })
  }

  function generator(seed: number, hasFloors: boolean) {
    const random = randomOf(seed)
    const int = (max: number) => Math.floor(random() * max)
    const pick = <T>(from: T[]): T => from[int(from.length)]!
    const amount = () => (1 + int(12)) * 50
    const reported = random() < 0.3 ? 60 : 0
    let count = 0

    /** The totals that an app sends with its food, or none. */
    const totals = () => ({
      ...(random() < 0.5 ? { calories: pick([0, 0.8, 1, 1.3]) * amount() } : {}),
      ...(random() < 0.3 ? { carbs: int(100) } : {}),
      ...(random() < 0.3 ? { waterMl: int(4) * 250 } : {})
    })
    const food = (app: string) => {
      const index = int(3)
      const id = `${app === 'a' ? 1 : 2}${index}111111-1111-4111-8111-111111111111`
      const portion = 1 + int(2)
      return {
        ...(app === 'k1' ? {} : { id }),
        name: NAMES[index],
        meal: ['LUNCH', 'LUNCH', 'DINNER'][index],
        logged_at: `${DAY}T12:0${index}:00Z`,
        quantity: `${portion}00 g`,
        carbs: 40 * portion,
        // Some apps send macros alone, or a new portion without its values
        ...(random() < 0.7 ? { calories: amount() } : {})
      }
    }
    const water = (app: string) => ({
      ...(app === 'k1' ? {} : { id: `${app === 'a' ? 3 : 4}1111111-1111-4111-8111-111111111111` }),
      name: 'Water',
      quantity: '500 ml',
      meal: 'SNACK',
      logged_at: `${DAY}T16:00:00Z`
    })
    const upload = (app: string): Op => {
      const items = [food(app), ...(random() < 0.4 ? [water(app)] : [])]
      if (random() < 0.4) items.push(food(app))
      const names = items.map((item) => item.name)
      const body = { items: items.filter((item, i) => names.indexOf(item.name) === i), ...totals() }
      const context = app === 'k1' ? NO_ID : { authType: 'oauth', oauthAppId: app }
      const source = app === 'k1' ? 'api_key:k1' : `oauth:${app}`
      return { source, run: () => post(context, body), isRequest: true }
    }
    const byApp = (app: string): Op => {
      const source = app === 'k1' ? 'api_key:k1' : `oauth:${app}`
      const index = int(3)
      const value = amount()
      const kind = random()
      if (kind < 0.55) return upload(app)
      if (kind < 0.65) {
        const body = { calories: value, waterMl: 500 }
        const context = app === 'k1' ? NO_ID : { authType: 'oauth', oauthAppId: app }
        // Without food of the app this would be a floor
        let isSent = false
        const run = () => {
          isSent ||= itemsIn(day).some((item) => isOf(source)(item) && item.name !== 'Water')
          return isSent && post(context, body)
        }
        return { source, run, isRequest: true }
      }
      if (kind < 0.85) {
        const run = () =>
          changeFood(source, index, (item) => [applyItemEdit(item, { calories: value })])
        return { source, run }
      }
      return { source, run: () => changeFood(source, index, () => []), isDelete: true }
    }
    const byHand = (): Op => {
      const id = `hand-${count++}`
      const [value, index] = [amount(), int(3)]
      const kind = random()
      const run = () => {
        const add = (item: object) =>
          change({ breakfast: [...(day?.breakfast ?? []), { id, source: 'manual', ...item }] })
        if (kind < 0.5) add({ name: 'Oats', calories: value, carbs: 30, fluidMl: 0 })
        else if (kind < 0.7) {
          const water = { water_ml: 250, fluidMl: 250, addsToSyncedTotal: true }
          add({ name: 'Water', entryType: 'HYDRATION', ...water })
        } else if (kind < 0.85) {
          changeFood('manual', index, (item) => [applyItemEdit(item, { calories: value })])
        } else changeFood('manual', index, () => [])
      }
      return { source: 'manual', run }
    }
    const bySync = (): Op => {
      const foods = Object.fromEntries(['Soup', 'Toast'].slice(int(2)).map((n) => [n, amount()]))
      const sum = Object.values(foods).reduce((a, b) => a + b, 0)
      return { source: 'yazio', run: sync(foods, reported && sum + reported), isRequest: true }
    }
    const floor = (): Op => {
      const app = pick(['one', 'two'])
      const calories = amount() * 3
      const run = () => post({ authType: 'oauth', oauthAppId: app }, { calories, waterMl: 2000 })
      return { source: `oauth:${app}`, run, isRequest: true, floor: calories }
    }
    const next = () =>
      pick([
        () => byApp('a'),
        () => byApp('b'),
        () => byApp('k1'),
        byHand,
        bySync,
        ...(hasFloors ? [floor] : [])
      ])()
    return { next, int, reported }
  }

  /** What counts of each food, by its ID. */
  const countedOf = (source?: string, isOther = false) =>
    itemsIn(withStatedAmounts(day ?? {}))
      .filter((item) => !source || isOf(source)(item) !== isOther)
      .map((item) => [
        item.id,
        Math.round(item.calories ?? 0),
        Math.round(item.carbs ?? 0),
        Math.round(recalculateNutritionTotals({ snacks: [item] }, () => true).waterMl)
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  const totalsOf = () => ['calories', 'carbs', 'waterMl'].map((key) => Math.round(day?.[key] ?? 0))

  it('counts what its foods and its floors give, and repeats change nothing', async () => {
    for (let seed = 1; seed <= 120; seed++) {
      day = null
      const { next, reported } = generator(seed, true)
      const last = new Map<string, Step>()
      const floors = new Map<string, { total: number; within: Set<string> }>()
      const deleted = new Set<string>()
      let hasSynced = false

      for (let i = 0; i < 9; i++) {
        const at = `seed ${seed}, step ${i}`
        const { source, run, isRequest, floor, isDelete } = next()
        const others = countedOf(source, true)
        const before = itemsIn(day)
        const isSent = (await run()) !== false

        const items = itemsIn(day)
        if (isRequest && isSent) last.set(source, run)
        if (source === 'yazio') hasSynced = true
        if (isDelete) {
          for (const { id } of before) if (!items.some((item) => item.id === id)) deleted.add(id)
        }
        if (floor !== undefined) {
          const own = items.filter((item) => item.source !== 'yazio').map((item) => item.id)
          const within = floors.get(source)?.within ?? new Set(own)
          floors.set(source, { total: floor, within })
        }
        // A food that the key sends anew under the same name takes the place of the former one
        const former = (item: any) =>
          before.filter((other) => other.name === item.name && isOf(source)(other))
        for (const { within } of source === 'api_key:k1' ? floors.values() : []) {
          for (const item of items.filter(isOf(source))) {
            if (former(item).some(({ id }) => within.has(id))) within.add(item.id)
          }
        }
        expect(countedOf(source, true), `(f) ${at}`).toEqual(others)
        expect(
          items.filter((item) => deleted.has(item.id)),
          `(e) ${at}`
        ).toEqual([])

        const counted = itemsIn(withStatedAmounts(day ?? {}))
        const sum = (of: any[]) => of.reduce((all, item) => all + (item.calories ?? 0), 0)
        let expected = sum(counted) + (hasSynced ? reported : 0)
        for (const { total, within } of floors.values()) {
          const beyond = counted.filter((item) => item.source !== 'yazio' && !within.has(item.id))
          expected = Math.max(expected, total + sum(beyond))
        }
        expect(Math.abs((day?.calories ?? 0) - expected), `(a, b) ${at}`).toBeLessThanOrEqual(1)
        if (floors.size) expect(day.waterMl, `(b) ${at}`).toBeGreaterThanOrEqual(2000)
        const { waterMl } = dayTotals(day ?? {})
        expect(Math.abs((day?.waterMl ?? 0) - waterMl), `(g) ${at}`).toBeLessThanOrEqual(1)

        const [totals, foods] = [totalsOf(), countedOf()]
        for (const again of last.values()) {
          await again()
          expect([totalsOf(), countedOf()], `(d) ${at}`).toEqual([totals, foods])
        }
      }
    }
  })

  it('adds up the water of several apps, also after their food is deleted', async () => {
    for (let seed = 1; seed <= 120; seed++) {
      day = null
      const random = randomOf(seed)
      const int = (max: number) => Math.floor(random() * max)
      const apps = ['a', 'b', 'c']
      const stated = new Map<string, number>()
      const floors = new Map<string, { total: number; within: Set<string> }>()

      for (let i = 0; i < 12; i++) {
        const app = apps[int(3)]!
        const waterMl = (1 + int(12)) * 250
        const kind = random()
        if (kind < 0.4) {
          const id = `${apps.indexOf(app) + 1}1111111-1111-4111-8111-111111111111`
          const food = { id, name: `Food of ${app}`, calories: 300, logged_at: `${DAY}T12:00:00Z` }
          await upload(app, { items: [{ ...food, meal: 'LUNCH' }], waterMl })
          stated.set(app, waterMl)
        } else if (kind < 0.7) {
          changeFood(`oauth:${app}`, 0, () => [])
        } else {
          const scale = ['one', 'two'][int(2)]!
          await upload(scale, { waterMl })
          const within = floors.get(scale)?.within ?? new Set(stated.keys())
          floors.set(scale, { total: waterMl, within })
        }
        const sumBeside = (within = new Set<string>()) =>
          [...stated].reduce((sum, [of, ml]) => sum + (within.has(of) ? 0 : ml), 0)
        const expected = Math.max(
          sumBeside(),
          ...[...floors.values()].map(({ total, within }) => total + sumBeside(within))
        )
        expect(day?.waterMl ?? 0, `seed ${seed}, step ${i}`).toBe(expected)
        change({})
        expect(day?.waterMl ?? 0, `(d) seed ${seed}, step ${i}`).toBe(expected)
      }
    }
  })

  it('is the same in whatever order the sources come', async () => {
    for (let seed = 1; seed <= 80; seed++) {
      const { next, int } = generator(seed, false)
      const ops = Array.from({ length: 8 }, next)
      const chains = Object.values(Object.groupBy(ops, ({ source }) => source)) as Op[][]
      const results: unknown[] = []
      for (let order = 0; order < 3; order++) {
        day = null
        const left = chains.map((chain) => [...chain])
        while (left.some((chain) => chain.length)) {
          const open = left.filter((chain) => chain.length)
          const op = open[int(open.length)]!.shift()!
          await op.run()
        }
        results.push([totalsOf(), countedOf()])
      }
      for (const result of results) expect(result, `seed ${seed}`).toEqual(results[0])
    }
  })
})
