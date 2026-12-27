import { expect, it } from 'vitest'
import { findEditedSessionLoad } from '../../../../server/utils/template-load'

const hour = (value: number) => ({
  steps: [{ type: 'Active', durationSeconds: 3600, power: { value, units: '%' } }]
})
const targeting = {
  refs: { ftp: 250, lthr: 0, maxHr: 0, thresholdPace: 0 },
  fallbackOrder: ['power' as const],
  workoutType: 'Ride'
}

it('keeps a zero load that was entered when the steps are edited', () => {
  const previous = { tss: 0, structuredWorkout: { ...hour(0.8), isLoadHandSet: true } }
  expect(findEditedSessionLoad(previous, hour(0.9), targeting, 'keep')).toBe(0)
  expect(findEditedSessionLoad(previous, hour(0.9), targeting, 'scale')).toBe(0)
})

it('calculates a zero load that nobody entered', () => {
  const previous = { tss: 0, structuredWorkout: hour(0.8) }
  expect(findEditedSessionLoad(previous, hour(0.9), targeting, 'keep')).toBeNull()
})
