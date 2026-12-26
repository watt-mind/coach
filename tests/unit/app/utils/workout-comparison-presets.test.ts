import { expect, it } from 'vitest'

import { defaultWorkoutComparisonPreset } from '../../../../app/utils/workout-comparison-presets'

const run = { averageHr: 150, distanceMeters: 10000 }

it.each([
  ['summary', [{ averageWatts: 200 }], 'threshold-progression'],
  ['summary', [], 'threshold-progression'],
  ['summary', [run], 'duration-vs-distance'],
  ['summary', [{}], 'training-load-comparison'],
  ['stream', [run], 'heart-rate-overlay'],
  ['stream', [{ distanceMeters: 10000 }], 'speed-overlay'],
  ['interval', [run], 'interval-hr-comparison'],
  ['interval', [{}], 'split-duration-comparison']
] as const)('opens %s of %j with %s', (mode, workouts, id) => {
  expect(defaultWorkoutComparisonPreset(mode, [...workouts])).toMatchObject({ id, mode })
})
