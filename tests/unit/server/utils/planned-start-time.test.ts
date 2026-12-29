import { expect, it } from 'vitest'
import { resolveNewWorkoutStartTime } from '../../../../server/utils/default-start-time'
import { sortByStartTime } from '../../../../server/utils/planned-start-time'

it.each([
  ['7:30', '07:30'],
  ['07:30:00', '07:30'],
  ['18:00', '18:00'],
  // Nothing that was accepted before is refused
  ['at dawn', 'at dawn']
])('gives a new workout at %s the start time %s', (entered, stored) => {
  expect(resolveNewWorkoutStartTime(entered, 'Ride', '06:00')).toBe(stored)
})

it('puts sessions in the order of the clock, those without a time last', () => {
  const sessions = ['18:00', '7:30', null, '07:30'].map((startTime, id) => ({ id, startTime }))
  expect(sortByStartTime(sessions).map(({ id }) => id)).toEqual([1, 3, 0, 2])
})
