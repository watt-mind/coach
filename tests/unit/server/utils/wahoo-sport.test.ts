import { expect, it } from 'vitest'

import { normalizeWahooSport } from '../../../../server/utils/activity-mapping'

it.each([
  [0, 'Ride'],
  [3, 'Run'],
  [4, 'Run'],
  [6, 'Walk'],
  [9, 'Hike'],
  [11, 'Ride'],
  [12, 'VirtualRide'],
  [25, 'Swim'],
  [66, 'Yoga'],
  [255, 'Other']
])('maps Wahoo workout type %i to %s', (id, type) => {
  expect(normalizeWahooSport(id)).toBe(type)
})
