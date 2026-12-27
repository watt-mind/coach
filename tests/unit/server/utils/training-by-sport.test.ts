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

it('does not count a workout without a load as 0 TSS', () => {
  const run = { type: 'Run', durationSec: 3600 }
  expect(describeBySport([{ ...run, tss: 80 }, run])).toBe(
    '  - Run: 2 workouts, 2.0 h, 80 TSS (1 workout has no load on record)'
  )
  expect(describeBySport([run])).toContain('unknown TSS (1 workout has')
  expect(describeBySport([{ ...run, tss: 0 }])).toBe('  - Run: 1 workouts, 1.0 h, 0 TSS')
})
