import { describe, expect, it } from 'vitest'
import { applyItemEdit, pickChangedFields } from '../../../../../server/utils/nutrition/items'
import { mergeSyncedWaterMl } from '../../../../../server/utils/nutrition/totals'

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

  it('scales food logged in the chat, whose portion is a quantity text', () => {
    const chat = { name: 'Oats', quantity: '100g', calories: 380, carbs: 60 }

    expect(applyItemEdit(chat, { quantity: '150 g' })).toMatchObject({ calories: 570, carbs: 90 })
    expect(applyItemEdit({ ...chat, quantity: '1 slice' }, { quantity: '2 slices' })).toMatchObject(
      { calories: 760 }
    )
    expect(applyItemEdit(chat, { quantity: '1 bowl' })).toMatchObject({ calories: 380 })

    const byAmount = applyItemEdit(chat, { amount: 200, unit: 'g' })
    expect(byAmount).toMatchObject({ amount: 200, calories: 760 })
    expect(byAmount).not.toHaveProperty('quantity')
  })

  it('brings the fluid of a drink to its new quantity', () => {
    const cola = { name: 'Cola', quantity: '500ml', calories: 210, water_ml: 500, fluidMl: 500 }

    expect(applyItemEdit(cola, { quantity: '750ml' })).toMatchObject({
      fluidMl: 750,
      water_ml: 750,
      calories: 315
    })
    expect(applyItemEdit(cola, { quantity: '1 l' })).toMatchObject({
      fluidMl: 1000,
      water_ml: 1000
    })
    expect(applyItemEdit(cola, { quantity: '1 can' })).toMatchObject({ fluidMl: 500 })
  })

  it('keeps the amount in step with a new quantity', () => {
    expect(applyItemEdit(rice, { quantity: '150g' })).toMatchObject({
      amount: 150,
      unit: 'g',
      calories: 300
    })
    expect(applyItemEdit(rice, { quantity: '2 cups' })).toMatchObject({
      amount: 2,
      unit: 'cups',
      calories: 200
    })
  })

  it('does not lose a small value on the way to a small amount and back', () => {
    const small = applyItemEdit({ ...rice, fat: 0.4 }, { amount: 10 })

    expect(applyItemEdit(small, { amount: 100 })).toMatchObject({ fat: 0.4, calories: 200 })
  })

  it('keeps a food without fluid dry', () => {
    const oil = { name: 'Oil', amount: 10, unit: 'ml', calories: 88, water_ml: 0, noFluid: true }

    expect(applyItemEdit(oil, { amount: 20 })).toMatchObject({ calories: 176, fluidMl: 0 })
  })
})

describe('food logged in the chat, edited by amount alone', () => {
  const coffee = { name: 'Coffee', quantity: '1 cup', calories: 150 }

  it('keeps the unit of the quantity text and scales', () => {
    expect(applyItemEdit(coffee, { amount: 2 })).toMatchObject({
      amount: 2,
      unit: 'cup',
      calories: 300
    })
  })

  it('keeps the displayed amount when only the unit of a quantity changes', () => {
    const drink = { name: 'Juice', quantity: '25 ml', water_ml: 25, calories: 100 }
    const edit = pickChangedFields(
      drink,
      drink,
      { amount: 25, unit: 'cl', calories: 100 },
      {
        nutrientsMatchAmount: true
      }
    )
    const saved = applyItemEdit(drink, edit!)

    expect(saved).toMatchObject({
      amount: 25,
      unit: 'cl',
      fluidMl: 250,
      water_ml: 250,
      calories: 100
    })
    expect(saved).not.toHaveProperty('quantity')
  })

  it('takes the amount the editor shows for the quantity text as unchanged', () => {
    const shown = { ...coffee, amount: 1, unit: 'cup' }

    expect(pickChangedFields(coffee, coffee, shown, { nutrientsMatchAmount: true })).toEqual({})
    expect(
      pickChangedFields(
        coffee,
        coffee,
        { ...shown, amount: 2, calories: 300 },
        { nutrientsMatchAmount: true }
      )
    ).toEqual({ amount: 2, calories: 300 })
  })
})

describe('applyItemEdit with another food in place of a drink', () => {
  it('keeps neither its energy nor how fast it is absorbed', () => {
    const cola = { id: 'a', name: 'Cola', calories: 139, carbs: 35, absorptionType: 'RAPID' }

    const water = applyItemEdit(cola, { name: 'Water', water_ml: 330 }, { replaced: true })

    expect(water).toMatchObject({ id: 'a', calories: 0, protein: 0, carbs: 0, fat: 0 })
    expect(water).not.toHaveProperty('absorptionType')
  })

  it('keeps neither its fluid nor its portion', () => {
    const water = { name: 'Water', amount: 500, unit: 'ml', water_ml: 500, fluidMl: 500 }

    const banana = applyItemEdit(water, { name: 'Banana', calories: 105 }, { replaced: true })

    expect(banana).not.toHaveProperty('amount')
    expect(banana.fluidMl || 0).toBe(0)
  })
})

describe('applyItemEdit with an amount and a quantity text but no unit', () => {
  const oats = { id: 'o', name: 'Oats', quantity: '80 g', calories: 300, carbs: 50 }

  it.each(['40 g', '40 grams'])('takes the unit from "%s" and scales', (quantity) => {
    expect(applyItemEdit(oats, { quantity, amount: 40 })).toMatchObject({
      amount: 40,
      unit: 'g',
      calories: 150,
      carbs: 25
    })
  })

  it('does not count an amount in grams in the stored cups', () => {
    const milk = { id: 'm', name: 'Muesli', amount: 1, unit: 'cup', calories: 300 }

    expect(applyItemEdit(milk, { quantity: '200 g', amount: 200 })).toMatchObject({
      unit: 'g',
      calories: 300
    })
  })

  it.each([
    [{ amount: 2 }, '3 eggs'],
    [{ amount: 2, unit: 'slice' }, '3 slices of bread']
  ])('scales %o to "%s"', (portion, quantity) => {
    const food: Record<string, any> = { id: 'e', name: 'Food', ...portion, calories: 140 }

    const edited = applyItemEdit(food, { quantity, amount: 3 })

    expect(edited).toMatchObject({ amount: 3, calories: 210 })
    expect(edited.unit).toBe(food.unit)
  })

  it('does not scale pieces without a unit to grams', () => {
    const eggs = { id: 'e', name: 'Eggs', amount: 2, calories: 140 }

    expect(applyItemEdit(eggs, { quantity: '200 g', amount: 200 })).toMatchObject({
      unit: 'g',
      calories: 140
    })
  })
})

describe('a corrected quantity with the unit spelled out', () => {
  it.each(['200 g', '200 grams', '200 gr'])('scales 100 g to %s', (quantity) => {
    const stored = { name: 'Rice', amount: 100, unit: 'g', calories: 150, carbs: 30 }

    expect(applyItemEdit(stored, { quantity })).toMatchObject({ calories: 300, carbs: 60 })
  })
})

describe('water that an edit makes of a logged food', () => {
  const bar = { id: 'b', name: 'Bar', amount: 1, unit: 'piece', calories: 200, source: 'manual' }
  const water = { name: 'Water', amount: 250, unit: 'ml', calories: 0 }
  const syncedDay = (item: object) => mergeSyncedWaterMl(1000, { snacks: [item] })

  it('comes on top of the synced total after a replacement', () => {
    const replaced = applyItemEdit(bar, water, { replaced: true })
    expect(replaced.addsToSyncedTotal).toBe(true)
    expect(syncedDay(replaced)).toBe(1250)
  })

  it('comes on top after an edit, and no longer once it is food again', () => {
    const edited = applyItemEdit(bar, water)
    expect(syncedDay(edited)).toBe(1250)
    expect(applyItemEdit(edited, { name: 'Soup', calories: 90 })).not.toHaveProperty(
      'addsToSyncedTotal'
    )
  })

  it("leaves a food app's own water within its total", () => {
    const imported = { ...water, id: 'y', source: 'yazio' }
    expect(applyItemEdit(imported, { amount: 500 })).not.toHaveProperty('addsToSyncedTotal')
  })
})

describe('calories that were worked out from the macros', () => {
  const macros = { name: 'Gel', carbs: 25, protein: 0, fat: 0 }
  const gel = { ...macros, id: 'a', calories: 100, uploadedAs: macros }

  it('follow a correction of the macros, also a second one', () => {
    const once = applyItemEdit(gel, { carbs: 50 })
    expect(once.calories).toBe(200)
    expect(applyItemEdit(once, { carbs: 30, calories: 200 }).calories).toBe(120)
  })

  it.each([
    ['the athlete enters them', gel, { carbs: 50, calories: 150 }, 150],
    [
      'the app stated them',
      { ...gel, uploadedAs: { ...macros, calories: 100 } },
      { carbs: 50 },
      100
    ],
    ['their origin is not stored', { ...macros, calories: 100 }, { carbs: 50 }, 100]
  ])('stay where %s', (_case, stored, edit, calories) => {
    expect(applyItemEdit(stored, edit).calories).toBe(calories)
  })
})
