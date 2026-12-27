import { expect, it } from 'vitest'
import { describeBySport } from '../../../../server/utils/training-by-sport'

it('keeps TRIMP apart from the TSS of a sport', () => {
  const ride = { type: 'Ride', durationSec: 3600 }
  expect(
    describeBySport([
      { ...ride, tss: 50 },
      { ...ride, trimp: 80 }
    ])
  ).toBe('  - Ride: 2 workouts, 2.0 h, 50 TSS, 80 TRIMP')
})
