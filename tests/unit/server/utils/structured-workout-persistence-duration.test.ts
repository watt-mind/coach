import { describe, expect, it } from 'vitest'
import { normalizeStructuredWorkoutForPersistence } from '../../../../server/utils/structured-workout-persistence'
import { normalizeTargetFormatPolicy } from '../../../../server/utils/workout-target-format-policy'

describe('the duration of a step with two duration fields', () => {
  it.each([
    [{ durationSec: 180, durationSeconds: 120 }, 180],
    [{ durationSec: 0, durationSeconds: 120 }, 120],
    [{ durationSeconds: 120 }, 120],
    [{ durationSec: 180, durationSeconds: 0 }, 180]
  ])('stores %j as %i seconds, as the shared reader reads it', (lengths, seconds) => {
    const saved = normalizeStructuredWorkoutForPersistence(
      { steps: [{ type: 'Active', name: 'Steady', ...lengths }] },
      {
        workoutType: 'Ride',
        refs: { ftp: 250, lthr: 160, maxHr: 190, thresholdPace: 0 },
        targetPolicy: { fallbackOrder: ['power', 'heartRate'] },
        targetFormatPolicy: normalizeTargetFormatPolicy(undefined)
      } as any
    )

    expect(saved.steps[0].durationSeconds).toBe(seconds)
    expect(saved.steps[0]).not.toHaveProperty('durationSec')
  })
})
