import { describe, expect, it } from 'vitest'
import { scheduledStructure } from '../../../../server/utils/canonical-planned-workout-write'
import { scheduledDurationSec } from '../../../../server/utils/scheduled-duration'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'

describe('scheduling a saved distance session (CW-1618)', () => {
  const run = {
    steps: [
      {
        type: 'Active',
        distance: 1000,
        prescribedBy: 'distance',
        pace: { metric: 'pace', kind: 'relative', relativeToThreshold: { min: 0.8, max: 0.8 } }
      }
    ]
  }
  // 1,000 m at 80% of the author's 4 m/s
  const saved = adaptStructuredWorkout(
    {
      steps: [
        {
          ...run.steps[0]!,
          pace: { ...run.steps[0]!.pace, rangeMps: { min: 3.2, max: 3.2 } }
        }
      ]
    },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot({ thresholdPace: 4 }) }
  )!
  const duration = (durationSec: number, thresholdPace = 5) =>
    scheduledDurationSec({
      saved,
      scheduled: scheduledStructure(saved, { thresholdPace }),
      durationSec,
      sportSettings: { thresholdPace },
      workoutType: 'Run'
    })

  it('calculates a duration again that came from the paces', () => {
    expect(duration(313)).toBeNull()
  })

  it('keeps a duration entered by hand, or without a pace of the athlete', () => {
    expect(duration(600)).toBe(600)
    expect(duration(313, 0)).toBe(313)
  })
})
