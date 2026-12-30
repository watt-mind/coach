import { describe, expect, it } from 'vitest'
import {
  architectWorkoutWrite,
  athletesLibrarySession
} from '../../../../../server/utils/plans/architect-workout'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../../shared/structured-workout-contract'

describe('a library session added to an active plan (CW-1627)', () => {
  // 1,000 m at 80% of the 4 m/s that the athlete had when it was saved
  const structuredWorkout = adaptStructuredWorkout(
    {
      steps: [
        {
          type: 'Active',
          distance: 1000,
          prescribedBy: 'distance',
          pace: {
            metric: 'pace',
            kind: 'relative',
            relativeToThreshold: { min: 0.8, max: 0.8 },
            rangeMps: { min: 3.2, max: 3.2 }
          }
        }
      ]
    },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot({ thresholdPace: 4 }) }
  )!

  it('lasts as long as it takes at the pace of today', () => {
    const profiles = [{ isDefault: true, thresholdPace: 5, types: [] }]
    const sent = {
      title: 'Run',
      type: 'Run',
      durationSec: 313,
      tss: null,
      category: 'Workout',
      structuredWorkout
    }
    const { fields } = architectWorkoutWrite(
      athletesLibrarySession(sent, profiles),
      undefined,
      profiles
    )
    expect(fields.durationSec).toBe(250)
  })
})
