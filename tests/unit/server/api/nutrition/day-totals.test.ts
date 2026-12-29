import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
import { withDeletions } from '../../../../../server/utils/nutrition/synced-day'
import {
  assumedMealWater,
  recalculateNutritionTotals,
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
  (foods: Record<string, number>): Step =>
  () => {
    const synced = normalizeYazioData(
      {},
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
    day = mergeYazioNutritionWithExisting(synced, day)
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
})
