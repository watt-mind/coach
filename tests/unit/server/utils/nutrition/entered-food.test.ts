import { describe, expect, it } from 'vitest'
import { comparableUnit } from '../../../../../shared/food-portion'
import { applyPlanTargets } from '../../../../../server/utils/nutrition/canonical-targets'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
import {
  withDeletions,
  withProviderSnapshot
} from '../../../../../server/utils/nutrition/synced-day'
import {
  normalizeFluidFields,
  recalculateTotalsAfterItemChange
} from '../../../../../server/utils/nutrition/totals'
import {
  mergeYazioNutritionWithExisting,
  normalizeYazioData
} from '../../../../../server/utils/yazio'

const banana = (id: string, amount = 100) => ({
  id,
  date: '2026-03-12T10:00:00.000Z',
  daytime: 'snack',
  type: 'simple_product',
  name: 'Banana',
  nutrients: {
    'energy.energy': 3 * amount,
    'nutrient.carb': 0.6 * amount,
    'nutrient.protein': 1,
    'nutrient.fat': 1
  },
  amount
})

const imported = (...ids: string[]) =>
  normalizeYazioData(
    {
      meals: {
        snack: {
          nutrients: {
            'energy.energy': 300 * ids.length,
            'nutrient.carb': 60 * ids.length,
            'nutrient.protein': ids.length,
            'nutrient.fat': ids.length
          }
        }
      }
    },
    { products: [], simple_products: ids.map((id) => banana(id)) as any, recipe_portions: [] },
    'athlete',
    '2026-03-12'
  )

describe('food deleted here that the service still reports', () => {
  const stored = imported('a', 'b')
  const meals = { snacks: [stored.snacks![0]] }
  const deleted = {
    ...stored,
    ...meals,
    ...recalculateTotalsAfterItemChange(stored, meals),
    ...withDeletions(stored, meals)
  }

  it('stays deleted through later syncs, and a new entry comes in', () => {
    const first = mergeYazioNutritionWithExisting(imported('a', 'b'), deleted)
    const second = mergeYazioNutritionWithExisting(imported('a', 'b', 'c'), first)

    expect(first.snacks.map((i: any) => i.id)).toEqual(['a'])
    expect(first.calories).toBe(300)
    expect(second.snacks.map((i: any) => i.id)).toEqual(['a', 'c'])
    expect(second.calories).toBe(600)
    expect(second.rawJson.deletedImports).toEqual(['b'])
  })

  it('is still known after an upload on the same day', () => {
    expect(withProviderSnapshot({ app: true }, deleted.rawJson)).toMatchObject({
      deletedImports: ['b']
    })
  })

  it('notes other food apart from imported food, and nothing when none is gone', () => {
    const own = { lunch: [{ id: 'x', source: 'manual' }] }
    expect(withDeletions(own, { lunch: [] })).toEqual({ rawJson: { deletedEntries: ['x'] } })
    expect(withDeletions(own, { lunch: [], dinner: own.lunch })).toEqual({})
  })

  it('remembers the last 50 deleted entries (CW-1602)', () => {
    let day: any = {}
    for (let i = 0; i < 60; i++) {
      day = { ...day, ...withDeletions({ ...day, lunch: [{ id: `f${i}` }] }, { lunch: [] }) }
    }
    expect(day.rawJson.deletedEntries).toHaveLength(50)
    expect(day.rawJson.deletedEntries.at(-1)).toBe('f59')
  })
})

describe('nutrients corrected on imported food', () => {
  const stored = imported('a')
  const item = applyItemEdit(stored.snacks![0], { calories: 250, carbs: 50 })
  const day = { ...stored, snacks: [item] }
  Object.assign(day, recalculateTotalsAfterItemChange(stored, { snacks: [item] }))

  it('stay through a sync, while the other values follow the service', () => {
    const synced = imported('a')
    synced.snacks![0].fat = 4

    const merged = mergeYazioNutritionWithExisting(synced, day)

    expect(merged.snacks[0]).toMatchObject({ calories: 250, carbs: 50, fat: 4 })
    expect(merged).toMatchObject({ calories: 250, carbs: 50 })
  })

  it('are not noted for a value that a client sends back rounded', () => {
    const food = { ...stored.snacks![0], calories: 231.4 }

    expect(applyItemEdit(food, { calories: 231, name: 'Ripe banana' })).not.toHaveProperty(
      'correctedNutrients'
    )
  })

  it('are noted for any value given in the chat (CW-1596)', () => {
    const food = { ...stored.snacks![0], sugar: 1.2 }

    expect(applyItemEdit(food, { sugar: 1.6 }, { exact: true })).toMatchObject({
      correctedNutrients: ['sugar']
    })
    expect(applyItemEdit(food, { sugar: 1.2 }, { exact: true })).not.toHaveProperty(
      'correctedNutrients'
    )
  })

  it('are brought to another amount from the service', () => {
    const product = (amount: number) =>
      normalizeYazioData(
        {},
        {
          products: [
            {
              id: 'p',
              date: '2026-03-12T10:00:00.000Z',
              daytime: 'snack',
              amount,
              product_nutrients: { 'energy.energy': 3, 'nutrient.carb': 0.6 }
            }
          ] as any,
          recipe_portions: []
        } as any,
        'athlete',
        '2026-03-12'
      )
    const first = product(100)
    const corrected = applyItemEdit(first.snacks![0], { calories: 250 })

    const merged = mergeYazioNutritionWithExisting(product(200), { ...first, snacks: [corrected] })

    expect(merged.snacks[0]).toMatchObject({ amount: 200, calories: 500, carbs: 120 })
  })
})

describe('the name and the absorption of imported food (CW-1602)', () => {
  const stored = imported('a')
  const { name } = stored.snacks![0]!
  const sync = (item: any) =>
    mergeYazioNutritionWithExisting(imported('a'), { ...stored, snacks: [item] }).snacks[0]
  const edited = applyItemEdit(stored.snacks![0]!, { name: 'Ripe one', absorptionType: 'DENSE' })

  it('stay as the athlete set them, sync after sync', () => {
    expect(sync(sync(edited))).toMatchObject({ name: 'Ripe one', absorptionType: 'DENSE' })
  })

  it('follow the service again once they are set back', () => {
    const again = sync(applyItemEdit(sync(edited), { name, absorptionType: 'BALANCED' }))
    expect(again.name).toBe(name)
    expect(again).not.toHaveProperty('correctedFields')
  })

  it('are no edit when a client sends them back unchanged', () => {
    const sent = applyItemEdit(stored.snacks![0]!, { name, absorptionType: 'BALANCED' })
    expect(sent).not.toHaveProperty('correctedFields')
  })

  it('let nutrients that were set back follow the service too', () => {
    const { calories } = stored.snacks![0]! as any
    const item = applyItemEdit(sync(applyItemEdit(stored.snacks![0]!, { calories: 100 })), {
      calories
    })
    expect(sync(item)).not.toHaveProperty('correctedNutrients')
  })
})

describe('a day total uploaded lower than its items', () => {
  const rice = { id: 'a', name: 'Rice', calories: 500, carbs: 100 }
  const oats = { id: 'b', name: 'Oats', calories: 300, carbs: 50 }
  const stored = { calories: 650, carbs: 120, breakfast: [rice], lunch: [oats] }

  it('stays when only a time changes, and moves with the items', () => {
    expect(
      recalculateTotalsAfterItemChange(stored, {
        breakfast: [{ ...rice, logged_at: '2026-03-12T07:15:00.000Z' }]
      })
    ).toMatchObject({ calories: 650, carbs: 120 })
    expect(recalculateTotalsAfterItemChange(stored, { lunch: [] })).toMatchObject({
      calories: 350,
      carbs: 70
    })
    expect(recalculateTotalsAfterItemChange(stored, { breakfast: [], lunch: [] }).calories).toBe(0)
  })
})

it('does not lower a day below the food that is left', () => {
  const [big, small] = [
    { id: 'a', calories: 500 },
    { id: 'b', calories: 100 }
  ]
  const day = { calories: 450, lunch: [big, small] }

  expect(recalculateTotalsAfterItemChange(day, { lunch: [small] }).calories).toBe(100)
})

it('counts dry food on a synced day as the next sync will', () => {
  const day = { waterMl: 1500, rawJson: { summary: { water_intake: 1500 } } }
  const toast = { name: 'Toast', calories: 90 }

  expect(recalculateTotalsAfterItemChange(day, { lunch: [toast] }).waterMl).toBe(1500)
  expect(
    recalculateTotalsAfterItemChange({ ...day, waterMl: 2000 }, { lunch: [toast] }).waterMl
  ).toBe(2000)
})

describe('drinks logged as hydration', () => {
  it.each([
    ['Coffee', 450],
    ['Beer', 250],
    ['Water', 500]
  ])('counts %s as in a meal', (name, ml) => {
    const drink = { name, water_ml: 500, entryType: 'HYDRATION' }
    expect(normalizeFluidFields(drink).hydrationContributionMl).toBe(ml)
  })

  it('keeps the value of a stored drink until it is renamed', () => {
    const stored = { name: 'Coffee', water_ml: 500, entryType: 'HYDRATION', hydrationFactor: 1 }

    expect(normalizeFluidFields(stored).hydrationContributionMl).toBe(500)
    expect(applyItemEdit(stored, { name: 'Beer' }).hydrationContributionMl).toBe(250)
  })

  it('keeps the value of a stored drink with a better name or another amount', () => {
    const stored = {
      name: 'Coffee',
      amount: 500,
      unit: 'ml',
      water_ml: 500,
      entryType: 'HYDRATION',
      hydrationFactor: 1
    }

    expect(applyItemEdit(stored, { name: 'Coffee, black' }).hydrationContributionMl).toBe(500)
    expect(applyItemEdit(stored, { amount: 400 }).hydrationContributionMl).toBe(400)
  })

  it('keeps water whose missing amount a client sends as zero', () => {
    const stored = { name: 'Water', water_ml: 250, entryType: 'HYDRATION' }
    const edit = { amount: 0, logged_at: '2026-03-12T07:15:00.000Z' }

    expect(applyItemEdit(stored, edit)).toMatchObject({
      water_ml: 250,
      hydrationContributionMl: 250
    })
  })

  it('takes a new amount for water stored as a volume alone', () => {
    const stored = { name: 'Water', water_ml: 250, entryType: 'HYDRATION' }

    expect(applyItemEdit(stored, { amount: 500 })).toMatchObject({
      water_ml: 500,
      hydrationContributionMl: 500
    })
  })
})

it.each([
  ['2 slices of bread', '1 slice of bread'],
  ['2 glasses of milk', '1 glass of milk']
])('halves the nutrients from "%s" to "%s"', (quantity, edited) => {
  const item = applyItemEdit(
    { name: 'Food', quantity, calories: 200, carbs: 40 },
    {
      quantity: edited
    }
  )

  expect(item).toMatchObject({ calories: 100, carbs: 20 })
})

it('keeps two foods counted in the same word apart', () => {
  expect(comparableUnit('slices of bread')).not.toBe(comparableUnit('slices of ham'))
})

it('shows the plan of the day as target, and a locked day its own', () => {
  const plan = { dailyTotals: { carbs: 300 } }

  expect(applyPlanTargets({ carbsGoal: 200 }, plan).carbsGoal).toBe(300)
  expect(applyPlanTargets({ carbsGoal: 200, isManualLock: true }, plan).carbsGoal).toBe(200)
})
