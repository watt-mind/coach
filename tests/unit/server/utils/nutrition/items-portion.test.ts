import { describe, expect, it } from 'vitest'
import { applyItemEdit } from '../../../../../server/utils/nutrition/items'

const rice = {
  id: 'a',
  name: 'Rice',
  amount: 100,
  unit: 'g',
  calories: 200,
  carbs: 30,
  protein: 4,
  fat: 1,
  fiber: 2.5,
  caffeine_mg: 10,
  water_ml: 60,
  fluidMl: 60
}

describe('applyItemEdit with a changed amount', () => {
  it('scales the nutrients and the fluid of the same unit', () => {
    expect(applyItemEdit(rice, { amount: 200 })).toMatchObject({
      amount: 200,
      calories: 400,
      carbs: 60,
      protein: 8,
      fat: 2,
      fiber: 5,
      caffeine_mg: 20,
      water_ml: 120,
      fluidMl: 120
    })
  })

  it('stores what the edit gives as given', () => {
    expect(applyItemEdit(rice, { amount: 200, calories: 350 })).toMatchObject({
      calories: 350,
      carbs: 60
    })
  })

  it.each([
    ['the unit changed', rice, { amount: 2, unit: 'cup' }],
    ['the new amount is zero', rice, { amount: 0 }],
    ['the stored amount is zero', { ...rice, amount: 0 }, { amount: 200 }],
    ['the stored amount is missing', { ...rice, amount: undefined }, { amount: 200 }]
  ])('does not scale when %s', (_case, stored, edit) => {
    expect(applyItemEdit(stored, edit)).toMatchObject({ calories: 200, carbs: 30 })
  })

  it('keeps nothing of the old food when the item was replaced', () => {
    const water = {
      id: 'a',
      name: 'Water',
      amount: 750,
      unit: 'ml',
      water_ml: 750,
      fluidMl: 750,
      entryType: 'HYDRATION',
      sodium_mg: 5
    }

    const replaced = applyItemEdit(
      water,
      { name: 'Rice', amount: 100, unit: 'g', calories: 130 },
      { replaced: true }
    )

    expect(replaced).toMatchObject({ id: 'a', calories: 130, fluidMl: 0, water_ml: 0 })
    expect(replaced).not.toHaveProperty('entryType')
    expect(replaced).not.toHaveProperty('sodium_mg')
  })
})
