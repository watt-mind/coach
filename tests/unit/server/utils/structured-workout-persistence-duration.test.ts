import { describe, expect, it } from 'vitest'
import {
  computeStructuredWorkoutMetrics,
  normalizeStructuredWorkoutForPersistence
} from '../../../../server/utils/structured-workout-persistence'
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

describe('repeats of a distance that takes a part of a second', () => {
  const split = { type: 'Active', distance: 22.86, targetSplit: '1:30/100yd' }
  const durationOf = (step: object) =>
    computeStructuredWorkoutMetrics(
      { steps: [{ reps: 40, steps: [step] }] },
      {
        workoutType: 'Swim',
        refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 1 },
        fallbackOrder: ['pace']
      }
    ).durationSec

  it('rounds the total, not each repeat', () => {
    // 40 x 25 yd at 1:30 per 100 yd
    expect(durationOf(split)).toBe(900)
  })

  it('keeps the send-off of a swim that has one', () => {
    expect(durationOf({ ...split, sendoffSeconds: 40 })).toBe(1600)
  })
})
