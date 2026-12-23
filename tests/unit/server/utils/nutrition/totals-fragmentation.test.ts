import { describe, expect, it } from 'vitest'
import { MEAL_LINKED_WATER_ML } from '../../../../../server/utils/nutrition/hydration'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
import {
  normalizeFluidFields,
  recalculateNutritionTotals
} from '../../../../../server/utils/nutrition/totals'

// CW-586: normalizeFluidFields spreads its argument. Spreading a string explodes
// it into character-indexed keys - {...'pasta'} => {0:'p',1:'a',...} - which then
// persists as an item with no name and no macros. An athlete reported exactly
// that: nutrition entries with no description and zero calories, whose stored
// items were "strings split into objects with numeric keys".

const numericKeys = (obj: Record<string, any>) => Object.keys(obj).filter((k) => /^\d+$/.test(k))

describe('normalizeFluidFields input guard (CW-586)', () => {
  it('does not fragment a string into character-indexed keys', () => {
    const result = normalizeFluidFields('pasta' as unknown as Record<string, any>)

    expect(numericKeys(result)).toEqual([])
    expect(result.name).toBeUndefined()
  })

  it.each([null, undefined, 42, true])('tolerates %p without producing junk keys', (input) => {
    const result = normalizeFluidFields(input as unknown as Record<string, any>)

    expect(numericKeys(result)).toEqual([])
    expect(result.fluidMl).toBe(0)
  })

  it('tolerates an array without spreading its indices', () => {
    const result = normalizeFluidFields(['a', 'b'] as unknown as Record<string, any>)

    expect(numericKeys(result)).toEqual([])
  })

  // Reads run over already-stored rows, and corrupt ones exist in production -
  // this must degrade, not throw, or the affected athletes lose those tools.
  it('does not throw on malformed stored input', () => {
    expect(() => normalizeFluidFields('bad' as unknown as Record<string, any>)).not.toThrow()
  })

  it('leaves a well-formed food item intact', () => {
    const item = { name: 'Oatmeal', calories: 320, carbs: 54, protein: 11, fat: 6 }

    const result = normalizeFluidFields(item)

    expect(result).toMatchObject(item)
    expect(result.fluidMl).toBe(0)
  })

  it('still derives hydration fields for a fluid item', () => {
    const result = normalizeFluidFields({ name: 'Water', entryType: 'HYDRATION', waterMl: 500 })

    expect(result.name).toBe('Water')
    expect(result.fluidMl).toBe(500)
    expect(result.hydrationContributionMl).toBe(500)
  })
})

describe('ounces and beverages (CW-960)', () => {
  it.each([
    { name: 'Chicken breast', quantity: '6 oz' },
    { name: 'Chicken breast', amount: 8, unit: 'oz' },
    { name: 'Steak', amount: 8, unit: 'ounces' },
    { name: 'Milk chocolate', quantity: '2 oz' },
    { name: 'Tuna in water', quantity: '5 oz' },
    { name: 'Watermelon', quantity: '10 oz' },
    { name: 'Whey protein powder', quantity: '1 oz' },
    { name: 'Salmon with white wine', quantity: '6 oz' },
    { name: '水果', quantity: '6 oz' }
  ])('gives no fluid to solid food %o', (item) => {
    expect(normalizeFluidFields(item)).toMatchObject({ fluidMl: 0, hydrationContributionMl: 0 })
  })

  it.each([
    { name: 'Water', quantity: '8 oz' },
    { name: 'Black coffee', amount: 8, unit: 'oz' },
    { name: 'Chocolate milk', quantity: '8 ounces' },
    { name: 'Broth', quantity: '8 fl oz' },
    { entryType: 'HYDRATION', amount: 8, unit: 'oz' }
  ])('keeps fluid for %o', (item) => {
    expect(normalizeFluidFields(item).fluidMl).toBe(237)
  })

  it.each(
    'Diet Coke|Red Bull|Ginger ale|IPA|Kefir|Bone broth|Tea with milk powder|Kaffee|Orangensaft|Koffie|Zumo de naranja|Café au lait|Succo di mela|Víz|Zöldtea|Narancslé|Зелёный чай|緑茶|牛奶'.split(
      '|'
    )
  )('keeps fluid for 12 oz of %s', (name) => {
    expect(normalizeFluidFields({ name, amount: 12, unit: 'oz' }).fluidMl).toBe(355)
  })

  it('keeps an item stored with fluid a drink when its ounces are edited', () => {
    const stored = { name: 'House special', amount: 12, unit: 'oz', water_ml: 355, fluidMl: 355 }

    expect(applyItemEdit(stored, { amount: 16 })).toMatchObject({ unit: 'oz', fluidMl: 473 })
  })

  it('keeps the meal water allowance for a meal of ounce-weighed food', () => {
    const totals = recalculateNutritionTotals({
      dinner: [{ name: 'Chicken breast', quantity: '6 oz' }]
    })

    expect(totals.waterMl).toBe(MEAL_LINKED_WATER_ML)
  })

  it('re-derives a drink when its ounce amount is edited', () => {
    const stored = normalizeFluidFields({ name: 'Water', amount: 8, unit: 'oz' })

    expect(applyItemEdit(stored, { amount: 16 }).fluidMl).toBe(473)
  })
})

describe('hydration factor words (CW-1092)', () => {
  it.each([
    ['Ginger tea', 0.9],
    ['Drumstick', 1],
    ['Steak', 1],
    ['Water with 10.0g collagen', 1],
    ['Gin and tonic', 0.5],
    ['Two beers', 0.5],
    ['Beer 0.0%', 0.85],
    ['Lattes', 0.9]
  ])('rates %s at %d', (name, factor) => {
    expect(normalizeFluidFields({ name, water_ml: 100 }).hydrationFactor).toBe(factor)
  })
})
