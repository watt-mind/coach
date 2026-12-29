import { describe, expect, it } from 'vitest'
import { recordedWorkoutCalories } from '../../../../../server/utils/nutrition-domain/energy'
import { hasLoggedNutritionData } from '../../../../../server/utils/nutrition-domain/metabolic-simulation'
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
