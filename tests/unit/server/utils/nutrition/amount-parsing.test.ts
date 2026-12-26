import { describe, expect, it } from 'vitest'
import { parseAmount, parseQuantity } from '../../../../../shared/food-portion'
import {
  estimateDrinkMl,
  extractFluidIntakeMl
} from '../../../../../server/utils/nutrition/hydration'
import { normalizeFluidFields } from '../../../../../server/utils/nutrition/totals'

describe('amounts as people write them', () => {
  it.each([
    ['0,5', '', 0.5],
    ['0.5', '', 0.5],
    ['1/2', '', 0.5],
    ['½', '', 0.5],
    ['1 1/2', '', 1.5],
    ['1½', '', 1.5],
    ['1,000', 'ml', 1000],
    ['1.000', 'ml', 1000],
    ['1,500', 'g', 1500],
    ['1,500', 'l', 1.5],
    ['0,500', 'ml', 0.5],
    ['1.000,5', 'ml', 1000.5],
    ['1/0', '', null]
  ])('reads %s %s', (text, unit, expected) => {
    expect(parseAmount(text, unit)).toBe(expected)
  })

  it('reads the portion of a quantity', () => {
    expect(parseQuantity('0,5 l')).toEqual({ amount: 0.5, unit: 'l' })
    expect(parseQuantity('1,000 ml')).toEqual({ amount: 1000, unit: 'ml' })
    expect(parseQuantity('1 1/2 cups')).toEqual({ amount: 1.5, unit: 'cups' })
  })

  it.each([
    ['0,5 L', 500],
    ['1/2 L', 500],
    ['½ l', 500],
    ['1,000 ml', 1000],
    ['1.000 ml', 1000],
    ['2x500ml', 1000],
    ['2 x 0,5 l', 1000],
    ['8 fl oz', 237]
  ])('counts the fluid of the quantity %s', (quantity, ml) => {
    expect(normalizeFluidFields({ name: 'Water', quantity }).fluidMl).toBe(ml)
    expect(extractFluidIntakeMl(`water ${quantity}`)).toBe(ml)
  })

  it('counts half a cup of a drink without a volume', () => {
    expect(estimateDrinkMl({ quantity: '1/2 cup' })).toBe(120)
  })
})

describe('water read from the raw text', () => {
  it.each([
    '8 oz steak',
    '1 cup rice',
    'a cup of rice',
    'rice, 1 cup',
    '200 g watermelon',
    'steak 8 oz and a glass of nothing'
  ])('takes no drink from %s', (text) => {
    expect(extractFluidIntakeMl(text)).toBe(0)
  })

  it.each([
    ['8 fl oz water', 237],
    ['8 oz water', 237],
    ['water, 8 oz', 237],
    ['a cup of coffee', 240],
    ['2 bottles', 1000],
    ['500ml + a glass of water', 750],
    ['8 oz steak and 500 ml water', 500]
  ])('takes the drink from %s', (text, ml) => {
    expect(extractFluidIntakeMl(text)).toBe(ml)
  })

  it('takes solid food by weight for no drink', () => {
    expect(normalizeFluidFields({ name: 'Steak', amount: 8, unit: 'oz' }).fluidMl).toBe(0)
    expect(normalizeFluidFields({ name: 'Rice', quantity: '2 dl' }).fluidMl).toBe(0)
  })
})
