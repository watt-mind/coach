import { expect, it } from 'vitest'

import { normalizeWahooWorkout } from '../../../../server/utils/wahoo'

it.each([
  ['0.0', null],
  ['34.6', 35]
])('reads a Wahoo TSS of %s as %s', (power_bike_tss_last, tss) => {
  const workout = {
    id: 1,
    starts: '2026-03-10T08:00:00Z',
    minutes: 60,
    workout_type_id: 0,
    workout_summary: { power_bike_tss_last }
  }

  expect(normalizeWahooWorkout(workout as any, 'user-1')).toMatchObject({ tss })
})
