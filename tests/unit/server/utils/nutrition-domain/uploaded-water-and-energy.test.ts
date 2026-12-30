import { describe, expect, it } from 'vitest'
import { recordedWorkoutCalories } from '../../../../../server/utils/nutrition-domain/energy'
import { hasLoggedNutritionData } from '../../../../../server/utils/nutrition-domain/metabolic-simulation'
import { dayTotals, itemKcal } from '../../../../../server/utils/nutrition/totals'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

const none = { calories: 0, carbs: 0, protein: 0, fat: 0 }

describe('a day with uploaded water only', () => {
  it.each([
    { name: 'Water', quantity: '500 ml' },
    { name: 'Water' },
    { name: 'Diet cola', quantity: '330 ml' }
  ])('holds no logged food: %j', (item) => {
    expect(hasLoggedNutritionData({ ...none, lunch: [{ ...item, ...none }] })).toBe(false)
  })

  it('holds food when an item is no drink', () => {
    expect(hasLoggedNutritionData({ lunch: [{ name: 'Bread', quantity: '2 slices' }] })).toBe(true)
  })
})

describe('the energy of a food with macros and 0 kcal (CW-1633)', () => {
  const gel = { id: 'gel', name: 'Gel', calories: 0, carbs: 25, protein: 0, fat: 0 }

  it.each([
    ['logged by hand', { source: 'manual', amount: 1, unit: 'serving' }, 100],
    ['logged in the chat', { source: 'ai' }, 100],
    ['stored long ago', {}, 100],
    ['uploaded by an app', { source: 'oauth:diary' }, 0],
    ['uploaded before keys had a source', { source: 'manual', meal: 'SNACK' }, 0],
    ['put in the place of an upload', { source: 'oauth:diary', importReplaced: true }, 100]
  ])('%s', (_, fields, kcal) => {
    const item = { ...gel, ...fields }
    expect(itemKcal(item)).toBe(kcal)
    // The total of the day stays the sum of what was entered.
    expect(dayTotals({ snacks: [item] }).calories).toBe(0)
  })
})

it('keeps the calories that the athlete cleared empty', () => {
  const [context] = metabolicService.resolveDayWorkoutContexts(
    [
      {
        id: 'w',
        source: 'whoop',
        date: new Date('2026-03-10T08:00:00Z'),
        durationSec: 3600,
        calories: null,
        kilojoules: 2092,
        manuallyEditedFields: ['calories']
      }
    ],
    [],
    'UTC'
  )

  expect(recordedWorkoutCalories(context)).toBe(0)
})
