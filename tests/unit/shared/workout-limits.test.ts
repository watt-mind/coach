import { expect, it } from 'vitest'

import { isPossibleSpeed } from '../../../shared/workout-limits'

it.each([
  ['Run', 10000, 3000, true],
  ['Run', 100, 9.58, true],
  ['Run', 10000, 300, false],
  ['Ride', 40000, 3600, true],
  ['Ride', 400000, 3600, false],
  ['Swim', 1500, 900, true],
  ['Swim', 15000, 900, false],
  ['Sailing', 100000, 3600, true],
  ['Run', null, 3600, true]
])('%s over %s m in %s s: %s', (type, meters, seconds, expected) => {
  expect(isPossibleSpeed(type, meters, seconds)).toBe(expected)
})
