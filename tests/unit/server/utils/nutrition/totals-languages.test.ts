import { describe, expect, it } from 'vitest'
import { extractFluidIntakeMl } from '../../../../../server/utils/nutrition/hydration'
import { normalizeFluidFields } from '../../../../../server/utils/nutrition/totals'

const fluid = (name: string, amount: number, unit: string) =>
  normalizeFluidFields({ name, amount, unit })

describe('drinks named in another language', () => {
  it.each([
    'water',
    'Wasser',
    'Mineralwasser',
    'víz',
    'Água',
    'Agua'.normalize('NFD'),
    'Eau minérale',
    'вода',
    '水',
    '矿泉水'
  ])('counts five decilitres of %s', (name) => {
    expect(fluid(name, 5, 'dl').hydrationContributionMl).toBe(500)
  })

  it('reads ounces of a drink as a volume', () => {
    expect(fluid('Orangensaft', 16, 'oz').fluidMl).toBe(473)
  })

  it.each(['Reis', 'Wassermelone', 'Schwein', 'Atún al agua', '水果', 'お茶漬け'])(
    'takes %s for food',
    (name) => {
      expect(fluid(name, 5, 'dl').fluidMl).toBe(0)
    }
  )

  it.each([
    ['0.0% beer', 425],
    ['0,0% beer', 425],
    ['Alkoholfreies Bier', 425],
    ['Bier', 250],
    ['10,0 % beer', 250],
    ['Kaffee', 450]
  ])('counts 500 ml of %s as %i ml', (name, ml) => {
    expect(fluid(name, 500, 'ml').hydrationContributionMl).toBe(ml)
  })

  it.each([
    'Müsli mit Milch',
    'Thunfisch im eigenen Saft',
    'Kaffee-Eis',
    'Schokolade 85% Kakao',
    'Chocolate negro cacao 70%',
    'Dulce de leche',
    'Taza de cereales con leche',
    'Vinagre de vino',
    'Riz au lait',
    'Lait en poudre',
    'Risotto al vino',
    'Gelato al caffè',
    'Rijst met melk',
    'Roast beef au jus',
    'Fekete bors',
    'Kakaós csiga',
    'Какао-порошок'
  ])('takes %s, which only holds a drink word, for food', (name) => {
    expect(fluid(name, 8, 'oz').fluidMl).toBe(0)
  })

  it.each([
    'Café con leche',
    'Cafe con leche',
    'Zumo de naranja',
    'Un vaso grande de agua',
    "Verre d'eau",
    'Batido de leche',
    'Lait au chocolat',
    "Bicchiere d'acqua",
    'Latte di mandorla',
    'Kaffee mit Milch',
    'Thee met melk',
    'Чай с молоком'
  ])('takes %s for a drink', (name) => {
    expect(fluid(name, 8, 'oz').fluidMl).toBe(237)
  })

  it('reads a volume before the drink in a message', () => {
    expect(extractFluidIntakeMl('Bebí 500 ml de agua')).toBe(500)
    expect(extractFluidIntakeMl('2 dl Müsli mit Milch')).toBe(0)
  })
})
