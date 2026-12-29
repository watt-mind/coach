import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
import { withDeletedImports } from '../../../../../server/utils/nutrition/synced-day'
import { recalculateTotalsAfterItemChange } from '../../../../../server/utils/nutrition/totals'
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

const upload = async (app: string, body: object) => {
  const handler = (await import('../../../../../server/api/nutrition/index.post')).default as any
  await handler({
    context: { authType: 'oauth', oauthAppId: app },
    body: { date: DAY, ...body }
  })
}
/** Saves meals as the item endpoint and the chat tools do. */
const change = (meals: Record<string, any[]>) => {
  day = {
    ...day,
    ...meals,
    ...recalculateTotalsAfterItemChange(day ?? {}, meals),
    ...withDeletedImports(day ?? {}, meals)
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

const replaceSoup: Step = () => {
  const meal = mealOf('Soup')
  change({
    [meal]: day[meal].map((item: any) =>
      applyItemEdit(item, { name: 'Stew', calories: 500 }, { replaced: true })
    )
  })
}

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
    ]
  ])('%s', async (_, { first = [], any, total: expected }) => {
    for (const order of orders(any)) {
      day = null
      for (const step of [...first, ...order]) await step()
      expect(day.calories).toBe(expected)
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
