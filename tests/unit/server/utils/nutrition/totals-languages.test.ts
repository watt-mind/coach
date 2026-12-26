import { describe, expect, it } from 'vitest'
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
})
