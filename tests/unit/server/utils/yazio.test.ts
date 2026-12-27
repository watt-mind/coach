import { describe, expect, it } from 'vitest'
import { applyItemEdit } from '../../../../server/utils/nutrition/items'
import { recalculateTotalsAfterItemChange } from '../../../../server/utils/nutrition/totals'
import {
  mergeYazioNutritionWithExisting,
  normalizeYazioData,
  type YazioConsumedItemsResponse,
  type YazioDailySummary
} from '../../../../server/utils/yazio'

describe('normalizeYazioData', () => {
  it('keeps recipe portions in the detailed meal log', () => {
    const summary: YazioDailySummary = {
      water_intake: 1200,
      goals: {
        'energy.energy': 2000
      },
      meals: {
        lunch: {
          nutrients: {
            'energy.energy': 600,
            'nutrient.carb': 56.1,
            'nutrient.protein': 21,
            'nutrient.fat': 30.3
          }
        }
      }
    }

    const items: YazioConsumedItemsResponse = {
      products: [],
      simple_products: [],
      recipe_portions: [
        {
          id: 'recipe-1',
          date: '2026-03-12T12:15:00.000Z',
          daytime: 'lunch',
          type: 'recipe_portion',
          recipe_name: 'Quinoa met rode bieten',
          serving: '1 portion',
          serving_quantity: 1,
          nutrients: {
            'energy.energy': 600,
            'nutrient.carb': 56.1,
            'nutrient.protein': 21,
            'nutrient.fat': 30.3
          }
        }
      ]
    }

    const result = normalizeYazioData(summary, items, 'user-1', '2026-03-12')

    expect(result.calories).toBe(600)
    expect(result.lunch).toEqual([
      expect.objectContaining({
        id: 'recipe-1',
        type: 'recipe_portion',
        product_name: 'Quinoa met rode bieten',
        calories: 600,
        carbs: 56.1,
        protein: 21,
        fat: 30.3,
        logged_at: '2026-03-12T12:15:00.000Z'
      })
    ])
  })

  it('recovers recipe portion macros from meal totals when Yazio omits them', () => {
    const summary: YazioDailySummary = {
      meals: {
        lunch: {
          nutrients: {
            'energy.energy': 600.1395,
            'nutrient.carb': 56.149425,
            'nutrient.protein': 20.976225,
            'nutrient.fat': 30.333175
          }
        }
      }
    }

    const items: YazioConsumedItemsResponse = {
      products: [],
      simple_products: [],
      recipe_portions: [
        {
          id: 'recipe-1',
          date: '2026-04-02 12:25:17',
          daytime: 'lunch',
          type: 'recipe_portion'
        }
      ]
    }

    const result = normalizeYazioData(summary, items, 'user-1', '2026-04-02')

    expect(result.lunch).toEqual([
      expect.objectContaining({
        id: 'recipe-1',
        type: 'recipe_portion',
        product_name: 'Recipe',
        calories: 600.1395,
        carbs: 56.149425,
        protein: 20.976225,
        fat: 30.333175,
        logged_at: '2026-04-02 12:25:17',
        nutrients: expect.objectContaining({
          'energy.energy': 600.1395,
          'nutrient.carb': 56.149425,
          'nutrient.protein': 20.976225,
          'nutrient.fat': 30.333175
        })
      })
    ])
  })

  it('assigns only the missing meal remainder to sparse recipe portions', () => {
    const summary: YazioDailySummary = {
      meals: {
        lunch: {
          nutrients: {
            'energy.energy': 600,
            'nutrient.carb': 56.1,
            'nutrient.protein': 21,
            'nutrient.fat': 30.3
          }
        }
      }
    }

    const items: YazioConsumedItemsResponse = {
      products: [
        {
          id: 'prod-1',
          date: '2026-03-12T12:00:00.000Z',
          daytime: 'lunch',
          type: 'product',
          amount: 1,
          serving: 'portion',
          product_id: 'product-1',
          serving_quantity: 1,
          product_nutrients: {
            'energy.energy': 150,
            'nutrient.carb': 10,
            'nutrient.protein': 5,
            'nutrient.fat': 2
          }
        } as any
      ],
      simple_products: [],
      recipe_portions: [
        {
          id: 'recipe-1',
          date: '2026-03-12T12:15:00.000Z',
          daytime: 'lunch',
          type: 'recipe_portion'
        }
      ]
    }

    const result = normalizeYazioData(summary, items, 'user-1', '2026-03-12')
    const lunch = result.lunch || []

    expect(lunch).toHaveLength(2)
    expect(lunch[1]).toEqual(
      expect.objectContaining({
        id: 'recipe-1',
        calories: 450,
        carbs: 46.1,
        protein: 16,
        fat: 28.3
      })
    )
  })

  it('marks normalized Yazio items with source metadata for future merges', () => {
    const summary: YazioDailySummary = {
      meals: {
        breakfast: {
          nutrients: {
            'energy.energy': 95,
            'nutrient.carb': 25
          }
        }
      }
    }

    const items: YazioConsumedItemsResponse = {
      products: [],
      simple_products: [
        {
          id: 'simple-1',
          date: '2026-04-03T08:15:00.000Z',
          name: 'Water',
          type: 'simple_product',
          daytime: 'breakfast',
          nutrients: {
            'energy.energy': 0
          }
        }
      ],
      recipe_portions: []
    }

    const result = normalizeYazioData(summary, items, 'user-1', '2026-04-03')

    expect(result.breakfast).toEqual([
      expect.objectContaining({
        id: 'simple-1',
        source: 'yazio'
      })
    ])
  })

  it('rounds top-level Int columns (calories, waterMl, caloriesGoal) to integers', () => {
    const summary: YazioDailySummary = {
      water_intake: 1250.6,
      goals: {
        'energy.energy': 2150.4
      },
      meals: {
        breakfast: { nutrients: { 'energy.energy': 412.6 } },
        lunch: { nutrients: { 'energy.energy': 618.2 } }
      }
    }

    const result = normalizeYazioData(
      summary,
      { products: [], simple_products: [], recipe_portions: [] },
      'user-1',
      '2026-04-03'
    )

    expect(result.calories).toBe(1031)
    expect(result.waterMl).toBe(1251)
    expect(result.caloriesGoal).toBe(2150)
  })
})

describe('mergeYazioNutritionWithExisting', () => {
  it('preserves app-managed items that are not part of the incoming Yazio payload', () => {
    const incoming = {
      userId: 'user-1',
      date: new Date('2026-04-03T00:00:00.000Z'),
      breakfast: [
        {
          id: 'yazio-1',
          source: 'yazio',
          name: 'Eggs',
          calories: 200,
          protein: 15,
          carbs: 2,
          fat: 14,
          logged_at: '2026-04-03T07:00:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const existing = {
      userId: 'user-1',
      date: new Date('2026-04-03T00:00:00.000Z'),
      breakfast: [
        {
          id: 'yazio-1',
          source: 'yazio',
          name: 'Eggs',
          calories: 200,
          protein: 15,
          carbs: 2,
          fat: 14,
          logged_at: '2026-04-03T07:00:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: [
        {
          id: 'manual-1',
          source: 'ai',
          name: 'Coffee',
          entryType: 'HYDRATION',
          water_ml: 300,
          fluidMl: 300,
          hydrationFactor: 0.9,
          hydrationContributionMl: 270,
          calories: 5,
          protein: 0,
          carbs: 0,
          fat: 0,
          logged_at: '2026-04-03T06:20:00.000Z'
        }
      ]
    }

    const merged = mergeYazioNutritionWithExisting(incoming, existing)

    expect(merged.snacks).toEqual([
      expect.objectContaining({
        id: 'manual-1',
        source: 'ai',
        water_ml: 300
      })
    ])
    expect(merged.waterMl).toBeGreaterThanOrEqual(270)
  })

  it('preserves manual fluid-unit overrides for matched Yazio items', () => {
    const incoming = {
      userId: 'user-1',
      date: new Date('2026-04-03T00:00:00.000Z'),
      breakfast: [
        {
          id: 'yazio-water-1',
          source: 'yazio',
          name: 'Water',
          unit: 'g',
          amount: 300,
          water_ml: 0,
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          logged_at: '2026-04-03T07:15:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const existing = {
      userId: 'user-1',
      date: new Date('2026-04-03T00:00:00.000Z'),
      breakfast: [
        {
          id: 'yazio-water-1',
          source: 'yazio',
          name: 'Water',
          unit: 'ml',
          amount: 300,
          water_ml: 300,
          fluidMl: 300,
          hydrationFactor: 1,
          hydrationContributionMl: 300,
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          logged_at: '2026-04-03T06:15:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const merged = mergeYazioNutritionWithExisting(incoming, existing)
    const breakfast = merged.breakfast as any[]

    expect(breakfast[0]).toEqual(
      expect.objectContaining({
        id: 'yazio-water-1',
        unit: 'ml',
        amount: 300,
        water_ml: 300,
        hydrationContributionMl: 300,
        logged_at: '2026-04-03T06:15:00.000Z'
      })
    )
  })
})

describe('mergeYazioNutritionWithExisting hydration total', () => {
  it('keeps an item marked as covered by a SET hydration total', () => {
    const item = { id: 'y1', source: 'yazio', name: 'Coffee', water_ml: 300 }

    const merged = mergeYazioNutritionWithExisting(
      { breakfast: [item] } as any,
      { breakfast: [{ ...item, coveredByHydrationTotal: true }] } as any
    )

    expect(merged.breakfast?.[0]).toMatchObject({ coveredByHydrationTotal: true })
  })
})

describe('mergeYazioNutritionWithExisting water total', () => {
  const incoming = (waterMl: number | null) => ({
    waterMl,
    breakfast: null,
    lunch: [{ id: 'y1', source: 'yazio', product_name: 'Rice', calories: 200 }],
    dinner: null,
    snacks: null
  })
  const drink = (water_ml: number, extra = {}) => ({
    id: `d${water_ml}`,
    name: 'Water',
    entryType: 'HYDRATION',
    water_ml,
    ...extra
  })
  const merge = (waterMl: number | null, snacks: any[]) =>
    mergeYazioNutritionWithExisting(incoming(waterMl), { snacks }).waterMl

  it("keeps Yazio's own total, with drinks logged here as a floor", () => {
    expect(merge(1500, [])).toBe(1500)
    // The same drink may also be in Yazio, so it is not added on top
    expect(merge(1500, [drink(500)])).toBe(1500)
    expect(merge(null, [drink(500)])).toBeGreaterThanOrEqual(500)
    expect(merge(300, [drink(2000)])).toBeGreaterThanOrEqual(2000)
  })

  it('counts fluid that was added to an item from Yazio', () => {
    const lunch = [
      { id: 'y1', source: 'yazio', product_name: 'Rice', entryType: 'HYDRATION', water_ml: 900 }
    ]
    const merged = mergeYazioNutritionWithExisting(incoming(300), { lunch })
    expect(merged.waterMl).toBeGreaterThanOrEqual(900)
  })

  it('adds quick-added water on top of the synced total, once per drink (CW-1277)', () => {
    const quick = drink(500, { addsToSyncedTotal: true })
    const first = mergeYazioNutritionWithExisting(incoming(1500), { snacks: [quick] })
    expect(first.waterMl).toBe(2000)
    expect(mergeYazioNutritionWithExisting(incoming(1500), first).waterMl).toBe(2000)
  })

  it('lets a total set by hand win', () => {
    const set = drink(800, { setsHydrationTotal: true })
    expect(merge(3000, [set])).toBe(800)
  })
})

describe('Yazio recipe portions', () => {
  it('splits the meal by fractional portions and counts them in servings', () => {
    const portion = (id: string, portionCount: number) => ({
      id,
      date: '2026-03-12T12:00:00.000Z',
      daytime: 'lunch' as const,
      type: 'recipe_portion',
      portion_count: portionCount
    })
    const result = normalizeYazioData(
      { meals: { lunch: { nutrients: { 'energy.energy': 600 } } } },
      { products: [], simple_products: [], recipe_portions: [portion('a', 0.5), portion('b', 1)] },
      'user-1',
      '2026-03-12'
    )

    expect(result.lunch).toEqual([
      expect.objectContaining({ calories: 200, amount: 0.5, unit: 'serving', portion_count: 0.5 }),
      expect.objectContaining({ calories: 400, amount: 1, unit: 'serving', portion_count: 1 })
    ])
  })
})

describe('corrections made in Yazio and here (CW-1391)', () => {
  const item = (hour: string, extra: Record<string, unknown> = {}) => ({
    id: 'y1',
    source: 'yazio',
    name: 'Eggs',
    calories: 200,
    logged_at: `2026-04-03T${hour}:00:00.000Z`,
    ...extra
  })
  const fromYazio = { yazioTimeDerived: true, yazioMealDerived: true }
  const merge = (stored: any, incoming = item('09', fromYazio)) =>
    mergeYazioNutritionWithExisting({ lunch: [incoming] }, stored)

  it('takes a time and meal that were corrected in Yazio', () => {
    const merged = merge({ breakfast: [item('07', fromYazio)] })

    expect(merged.breakfast || []).toEqual([])
    expect(merged.lunch).toEqual([expect.objectContaining(item('09', fromYazio))])
  })

  it('keeps a time and meal that were corrected here, also where Yazio agreed for a while', () => {
    const local = { yazioTimeDerived: false, yazioMealDerived: false }
    const merged = merge({ breakfast: [item('07', local)] })
    expect(merged.breakfast).toEqual([expect.objectContaining(item('07', local))])

    const agreed = merge({ lunch: [item('09', local)] })
    expect(agreed.lunch).toEqual([expect.objectContaining(item('09', local))])
  })

  it('reads a difference in an unmarked item as a correction made here', () => {
    const merged = merge({ breakfast: [item('07')] })
    expect(merged.breakfast).toEqual([
      expect.objectContaining(item('07', { yazioTimeDerived: false, yazioMealDerived: false }))
    ])
    // Without a difference the next correction in Yazio arrives
    expect(merge({ lunch: [item('09')] }).lunch).toEqual([
      expect.objectContaining(item('09', fromYazio))
    ])
  })
})

describe('a Yazio sync of food without figures of its own', () => {
  const summary = {
    meals: { lunch: { nutrients: { 'energy.energy': 600, 'nutrient.carb': 80 } } }
  }
  const at = { date: '2026-04-03T12:00:00.000Z', daytime: 'lunch' }
  const normalize = (items: any) =>
    normalizeYazioData(
      summary,
      { products: [], simple_products: [], recipe_portions: [], ...items },
      'user-1',
      '2026-04-03'
    )
  const simple = {
    simple_products: [{ ...at, id: 's1', name: 'Pasta', type: 'simple_product' }]
  }
  const unresolved = {
    products: [{ ...at, id: 'p1', product_id: 'x', amount: 300, unresolved_product: true }]
  }
  const replace = (day: any) => {
    const lunch = [
      applyItemEdit(day.lunch[0], { name: 'Rice', calories: 500, carbs: 100 }, { replaced: true })
    ]
    return { ...day, lunch, ...recalculateTotalsAfterItemChange(day, { lunch }) }
  }

  it('keeps the meal of a simple product on the next sync', () => {
    const stored = normalize(simple)

    const merged = mergeYazioNutritionWithExisting(normalize(simple), stored)

    expect(merged).toMatchObject({ calories: 600, carbs: 80 })
  })

  it.each([
    ['simple product', simple],
    ['product that could not be looked up', unresolved]
  ])('counts food put in the place of a %s once, also after a sync', (_, items) => {
    const replaced = replace(normalize(items))
    expect(replaced.calories).toBe(500)

    const merged = mergeYazioNutritionWithExisting(normalize(items), replaced)

    expect(merged).toMatchObject({ calories: 500, carbs: 100 })
  })

  it('keeps an uploaded total below the last figure of Yazio after a food was replaced', () => {
    const uploaded = { ...replace(normalize(simple)), calories: 580 }

    expect(mergeYazioNutritionWithExisting(normalize(simple), uploaded).calories).toBe(580)
  })

  it('does not hold on to that figure on a day with other food either', () => {
    const own = { id: 'own', name: 'Rice', source: 'manual', calories: 300, carbs: 60 }
    const stored = normalize(simple)
    Object.assign(stored.lunch![0]!, { calories: 0, carbs: 0 })
    Object.assign(stored, { dinner: [own], calories: 900, carbs: 140 })
    const smaller = normalize(simple)
    Object.assign(smaller, { calories: 400, carbs: 50 })
    Object.assign(smaller.lunch![0]!, { calories: 400, carbs: 50 })

    expect(mergeYazioNutritionWithExisting(smaller, stored)).toMatchObject({
      calories: 700,
      carbs: 110
    })
  })

  it('does not hold on to the figure of a day stored before items had a part of it', () => {
    const stored = normalize(simple)
    Object.assign(stored.lunch![0]!, { calories: 0, carbs: 0 })
    const first = mergeYazioNutritionWithExisting(normalize(simple), stored)

    const smaller = normalizeYazioData(
      { meals: { lunch: { nutrients: { 'energy.energy': 400, 'nutrient.carb': 50 } } } },
      { products: [], recipe_portions: [], ...(simple as any) },
      'user-1',
      '2026-04-03'
    )

    expect(mergeYazioNutritionWithExisting(smaller, first)).toMatchObject({
      calories: 400,
      carbs: 50
    })
  })
})

describe('a Yazio sync of a drink whose portion was corrected', () => {
  const day = (amount: number) =>
    normalizeYazioData(
      {},
      {
        products: [
          {
            id: 'p1',
            product_id: 'x',
            date: '2026-04-03T12:00:00.000Z',
            daytime: 'lunch',
            amount,
            product_name: 'Sports drink',
            product_nutrients: { 'energy.energy': 0.4, 'nutrient.carb': 0.1 }
          } as any
        ],
        simple_products: [],
        recipe_portions: []
      },
      'user-1',
      '2026-04-03'
    )
  const stored = () => {
    const imported = day(300)
    return { ...imported, lunch: [applyItemEdit(imported.lunch![0], { unit: 'ml' })] }
  }

  it('keeps the amount, the nutrients and the fluid of the correction together', () => {
    const imported = stored()
    const corrected = { ...imported, lunch: [applyItemEdit(imported.lunch[0]!, { amount: 150 })] }

    const merged = mergeYazioNutritionWithExisting(day(300), corrected)

    expect(merged.lunch![0]).toMatchObject({ amount: 150, carbs: 15, calories: 60, fluidMl: 150 })
    expect(merged.carbs).toBe(15)
    // And again, as the next sync sees what this one stored
    expect(mergeYazioNutritionWithExisting(day(300), merged).carbs).toBe(15)
  })

  it('takes a portion that was changed in Yazio whole', () => {
    const merged = mergeYazioNutritionWithExisting(day(500), stored())

    expect(merged.lunch![0]).toMatchObject({ amount: 500, carbs: 50 })
    expect((merged.lunch![0] as any).water_ml).not.toBe(300)
  })
})

describe('a Yazio sync of solid food whose portion was corrected', () => {
  const day = (amount: number, unresolved = false) =>
    normalizeYazioData(
      {},
      {
        products: [
          {
            id: 'p1',
            product_id: 'x',
            date: '2026-04-03T12:00:00.000Z',
            daytime: 'lunch',
            amount,
            ...(unresolved
              ? { unresolved_product: true }
              : { product_name: 'Muesli', product_nutrients: { 'energy.energy': 1.3 } })
          } as any
        ],
        simple_products: [],
        recipe_portions: []
      },
      'user-1',
      '2026-04-03'
    )
  const corrected = (imported: ReturnType<typeof day>) => ({
    ...imported,
    lunch: [applyItemEdit(imported.lunch![0], { amount: 50 })]
  })

  it('keeps the amount and the nutrients of the correction, sync after sync', () => {
    const merged = mergeYazioNutritionWithExisting(day(100), corrected(day(100)))

    expect(merged.lunch![0]).toMatchObject({ amount: 50, calories: 65 })
    expect(merged.calories).toBe(65)
    expect(mergeYazioNutritionWithExisting(day(100), merged).calories).toBe(65)
  })

  it('works out the figures of a product that was looked up only after the correction', () => {
    const stored = corrected(day(100, true))

    const merged = mergeYazioNutritionWithExisting(day(100), stored)

    expect(merged.lunch![0]).toMatchObject({ amount: 50, calories: 65 })
  })
})
