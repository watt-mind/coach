import { expect, it } from 'vitest'

import { describeIntakeLevel } from '../../../../../server/utils/nutrition/intake-level'

const days = (calories: number, caloriesGoal?: number) =>
  Array.from({ length: 3 }, () => ({ calories, caloriesGoal }))

it('tells the model when the intake is below what the body needs at rest (CW-1642)', () => {
  const low = describeIntakeLevel(days(1250, 1300), 52)
  expect(low).toContain('1250 kcal a day is less than the roughly 1450 kcal')
  expect(low).toContain('The calorie goal is too low as well')
  expect(describeIntakeLevel(days(1250, 2300), 52)).not.toContain('goal is too low')
  expect(describeIntakeLevel(days(2850, 2900), 75)).toBe(
    '\nAVERAGE INTAKE: 2850 kcal a day over 3 days with calories. Use this number, do not calculate your own.\n'
  )
})

it('draws no conclusion without calories or a weight, or from a deficit of a heavy athlete', () => {
  expect(describeIntakeLevel([{ calories: null, protein: 80 }], 52)).toBe('')
  expect(describeIntakeLevel([{ calories: 900 }], null)).toBe('')
  expect(describeIntakeLevel([{ calories: 2000 }], 110)).toBe('')
})
