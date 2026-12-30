import { expect, it } from 'vitest'

import { describeIntakeLevel } from '../../../../../server/utils/nutrition/intake-level'

const today = new Date('2026-12-30')
const days = (calories: number[], caloriesGoal?: number) =>
  calories.map((kcal, i) => ({
    date: new Date(today.getTime() - (i + 1) * 86_400_000),
    calories: kcal,
    caloriesGoal
  }))

it('tells the model when the intake is below what the body needs at rest (CW-1642)', () => {
  const low = describeIntakeLevel(days([1200, 1250, 1300], 1300), 52, today)
  expect(low).toContain('1250 kcal a day is less than the roughly 1450 kcal')
  expect(low).toContain('The calorie goal is too low as well')
  expect(describeIntakeLevel(days([1250], 2300), 52, today)).not.toContain('goal is too low')
  expect(describeIntakeLevel(days([2850, 2850], 2900), 75, today)).toBe(
    '\nAVERAGE INTAKE: 2850 kcal a day over 2 days with calories, without today. Use this number, do not calculate your own.\n'
  )
})

it('leaves out the day that is not over yet', () => {
  const soFar = { date: today, calories: 400 }
  expect(describeIntakeLevel([soFar], 70, today)).toBe('')
  expect(describeIntakeLevel([soFar, ...days([2400, 2400])], 70, today)).toMatch(
    /^\nAVERAGE INTAKE: 2400 kcal a day over 2 days[^\n]*\n$/
  )
})

it('draws no conclusion without calories or a weight, or from a deficit of a heavy athlete', () => {
  const [day] = days([900])
  expect(describeIntakeLevel([{ ...day!, calories: null, protein: 80 }], 52, today)).toBe('')
  expect(describeIntakeLevel([day!], null, today)).toBe('')
  expect(describeIntakeLevel(days([2000]), 110, today)).toBe('')
})
