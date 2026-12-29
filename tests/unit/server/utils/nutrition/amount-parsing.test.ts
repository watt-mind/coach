import { describe, expect, it } from 'vitest'
import { findVolumes, parseAmount, parseQuantity } from '../../../../../shared/food-portion'
import {
  estimateDrinkMl,
  extractFluidIntakeMl
} from '../../../../../server/utils/nutrition/hydration'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'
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

  it.each(['2 X 40 g', '40 g X 2'])('scales calories when editing %s', (quantity) => {
    const item = { name: 'Oats', quantity, calories: 300 }
    expect(applyItemEdit(item, { amount: 40, unit: 'g' }).calories).toBe(150)
  })

  it('reads the portion of a quantity', () => {
    expect(parseQuantity('0,5 l')).toEqual({ amount: 0.5, unit: 'l' })
    expect(parseQuantity('1,000 ml')).toEqual({ amount: 1000, unit: 'ml' })
    expect(parseQuantity('1 1/2 cups')).toEqual({ amount: 1.5, unit: 'cups' })
    expect(parseQuantity('3 x 40 g')).toEqual({ amount: 120, unit: 'g' })
    expect(parseQuantity('0,1 l x 3')).toEqual({ amount: 0.3, unit: 'l' })
  })

  it.each([
    ['0,5 L', 500],
    ['1/2 L', 500],
    ['½ l', 500],
    ['1,000 ml', 1000],
    ['1.000 ml', 1000],
    ['2x500ml', 1000],
    ['2 x 0,5 l', 1000],
    ['8 fl oz', 237],
    ['250ml x 2', 500]
  ])('counts the fluid of the quantity %s', (quantity, ml) => {
    expect(normalizeFluidFields({ name: 'Water', quantity }).fluidMl).toBe(ml)
    expect(extractFluidIntakeMl(`water ${quantity}`)).toBe(ml)
  })

  it('counts every bottle before punctuation without truncating decimal multipliers', () => {
    expect(extractFluidIntakeMl('Water 500 ml x 2.')).toBe(1000)
    expect(findVolumes('250 ml × 3, then 500 ml').map(({ ml }) => ml)).toEqual([750, 500])
    expect(findVolumes('250 ml × 2,5')[0]?.ml).not.toBe(500)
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
    'steak 8 oz and a glass of nothing',
    'a cup of tea biscuits'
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
    ['8 oz steak and 500 ml water', 500],
    ['8 oz steak with a glass of wine', 250],
    ['oatmeal with 200 ml milk', 200],
    ['500 ml cordial with water', 500],
    ['500 ml Wasser and a cup of tea', 740]
  ])('takes the drink from %s', (text, ml) => {
    expect(extractFluidIntakeMl(text)).toBe(ml)
  })

  it('takes solid food by weight for no drink', () => {
    expect(normalizeFluidFields({ name: 'Steak', amount: 8, unit: 'oz' }).fluidMl).toBe(0)
    expect(normalizeFluidFields({ name: 'Rice', quantity: '2 dl' }).fluidMl).toBe(0)
    expect(normalizeFluidFields({ name: 'Tea biscuit', amount: 2, unit: 'oz' }).fluidMl).toBe(0)
  })

  it('keeps the fluid of a drink with a name in another language', () => {
    const milk = { name: 'Tej', amount: 2, unit: 'dl', water_ml: 200, fluidMl: 200 }
    expect(applyItemEdit(milk, { amount: 3 }).fluidMl).toBe(300)
    const beer = { name: 'Sör', amount: 500, unit: 'ml', water_ml: 500, fluidMl: 500 }
    expect(applyItemEdit(beer, { amount: 33, unit: 'cl', water_ml: 500 }).fluidMl).toBe(330)
  })
})

it('scales stored decimal quantities and leaves ambiguous localized portions alone', async () => {
  const { portionOf, portionFactor } = await import('../../../../../shared/food-portion')
  expect(portionFactor(portionOf({ quantity: '100.000 g' }), { amount: 150, unit: 'g' })).toBe(1.5)
  expect(portionOf({ quantity: '1,500 g' })).toBeNull()
})

it('does not silently reinterpret an ambiguous typed amount on the next edit', () => {
  const first = applyItemEdit({ quantity: '100 g', calories: 200 }, { quantity: '1.500 g' })
  expect(first.calories).toBe(200)
  expect(applyItemEdit(first, { amount: 150, unit: 'g' }).calories).toBe(200)
  const drink = applyItemEdit({ name: 'Water' }, { quantity: '1.500 ml' })
  expect(drink.fluidMl).toBe(0)
  expect(applyItemEdit({ quantity: '100.000 g', calories: 200 }, { amount: 150 }).calories).toBe(
    300
  )
})

it('does not scale from an ambiguous stored portion', () => {
  expect(parseQuantity('1.500 g', 'stored')).toBeNull()
  expect(
    applyItemEdit({ quantity: '1.500 g', calories: 1100 }, { amount: 750, unit: 'g' }).calories
  ).toBe(1100)
})

it.each(['1 500 ml', '1 500,0 ml'])('logs the entire drink for %s', (quantity) => {
  expect(normalizeFluidFields({ name: 'Eau', quantity }).fluidMl).toBe(1500)
  expect(parseQuantity(quantity)).toEqual({ amount: 1500, unit: 'ml' })
})

it.each([
  ['Agua', '0,5 litros', 500],
  ['Eau', '50 centilitres', 500],
  ['Wasser', '500 Milliliter', 500],
  ['Víz', '2 deciliter', 200],
  ['水', '500ミリリットル', 500],
  ['水', '５００ｍｌ', 500]
] as const)('logs %s measured in %s', (name, quantity, expected) => {
  expect(normalizeFluidFields({ name, quantity }).fluidMl).toBe(expected)
  expect(extractFluidIntakeMl(name + ' ' + quantity)).toBe(expected)
})

it.each([
  ['water bottle 1 500 ml', 500],
  ['Gatorade 2 500 ml', 500],
  ['at 10 500 ml water', 500],
  ['at 10 500 ml x 2 water', 1000],
  ['Km 30 500 ml x 3 water', 1500],
  ['2 x 1 500 ml water', 3000],
  ['Km 30 500 ml water', 500],
  ['um 18 500 ml Bier', 500],
  ['Lap 12 330 ml cola', 330],
  ['Vitamin B 12 500 ml water', 500],
  ['Day 2 500 ml water', 500],
  ['Day 2 500 ml bottles of water', 500],
  ['at 10 500 ml bottle of water', 500],
  ['um 10 500 ml Flasche Wasser', 500],
  ["à 10 500 ml bouteille d'eau", 500],
  ['at 7 330 ml can of cola', 330],
  ['Km 30 500 ml bottle water', 500],
  ['ride 90 500 ml bottle water, 2 gels', 500],
  ['Day 2 500 ml bottle of water', 500],
  ['drank 2 500 ml bottles of water', 1000],
  ['drank 6 500 ml bottles of water', 3000],
  ['drank 7 500 ml bottles of water', 500],
  ['7 500 ml bottles of water', 3500],
  ['2 1 000 ml bottles water', 2000],
  ['2 1 000 ml water', 1000],
  ['drank 2 1 000 ml bottles of water', 2000],
  ['Lap 2 1 000 ml bottle of water', 1000],
  ['2 500ml bottles of water', 1000],
  ['3 330 ml cans of beer', 990],
  ['2 250 ml tazze di acqua', 500],
  ['2 500 ml Flaschen Wasser', 1000],
  ['2 500 ml bouteilles d’eau', 1000],
  ['2 500 ml botellas de agua', 1000],
  ['2 500 ml palack víz', 1000],
  ['2 500 ml ボトル 水', 1000],
  ['1 500 ml water', 1500],
  ['water 1 500 ml', 1500]
] as const)('distinguishes counts from grouped amounts in %s', (text, ml) => {
  expect(findVolumes(text).map((v) => v.ml)).toEqual([ml])
  expect(extractFluidIntakeMl(text)).toBe(ml)
})

it('counts individual yoghurt portions', () => {
  expect(parseQuantity('2 200g yoghurts')).toEqual({ amount: 400, unit: 'g' })
})

it.each([
  ['вода 1.500 мл', 1500],
  ['agua 1.500 mililitros', 1500],
  ['水 1,500 ミリリットル', 1500],
  ['agua, 50 centilitros', 500],
  ['вода 1,5 литра', 1500],
  ['вода 2 литров', 2000],
  ['вода 1.500 миллилитров', 1500]
] as const)('uses the same volume names throughout %s', (text, ml) => {
  expect(extractFluidIntakeMl(text)).toBe(ml)
})

it.each([
  ['1 200 g rice', 1200, 'g'],
  ['1 500 ml eau', 1500, 'ml'],
  ['1 000 g rice', 1000, 'g'],
  ['2 250 ml tazze', 500, 'ml']
] as const)('uses the unit and portion word in %s', (text, amount, unit) => {
  expect(parseQuantity(text)).toEqual({ amount, unit })
})

it('halves the nutrients when editing 1 200 g of rice to 600 g', () => {
  const rice = { quantity: '1 200 g rice', calories: 1560, carbs: 336, protein: 32 }
  expect(applyItemEdit(rice, { quantity: '600 g' })).toMatchObject({
    calories: 780,
    carbs: 168,
    protein: 16
  })
})

it('keeps decimal millilitres separate from a preceding time', () => {
  expect(findVolumes('at 10 500,5 ml water')[0]?.ml).toBe(500.5)
})

it.each([
  ['Eau 1 000 ml', 1000],
  ['вода 1 000 мл', 1000],
  ['drank 1 000 ml water', 1000],
  ['1 000 ml bottle of water', 1000],
  ['Wasser 2 000 ml', 2000],
  ['eau 1 050 ml', 1050]
] as const)('keeps a zero-prefixed group in %s', (text, ml) => {
  expect(findVolumes(text).map((volume) => volume.ml)).toEqual([ml])
  expect(extractFluidIntakeMl(text)).toBe(ml)
})

it('keeps a zero-prefixed group even before a container name', () => {
  expect(parseQuantity('1 050 ml bottle')).toEqual({ amount: 1050, unit: 'ml' })
})

it.each([
  'at',
  'mile',
  'ride',
  'lap',
  'day',
  'm',
  'h',
  'um',
  'Kilometer',
  'Tag',
  'a las',
  'kilómetro',
  'día',
  'à',
  'kilomètre',
  'jour',
  'óra',
  'kilométer',
  'nap',
  'alle',
  'chilometro',
  'giorno',
  '時',
  'キロ',
  '日目',
  'om',
  'ronde',
  'dag',
  'в',
  'км',
  'день',
  '点',
  '公里',
  '第'
])('keeps a number after %s out of the bottle count', (prefix) => {
  expect(findVolumes(prefix + ' 2 500 ml bottle of water').map((v) => v.ml)).toEqual([500])
})

it('counts two bottles with a grouped size in a quantity', () => {
  expect(parseQuantity('2 1 000 ml bottles water')).toEqual({ amount: 2000, unit: 'ml' })
})
