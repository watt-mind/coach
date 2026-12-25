import { describe, expect, it } from 'vitest'
import {
  computeStrengthExerciseMetrics,
  computeStructuredWorkoutMetrics
} from '../../../../server/utils/structured-workout-persistence'
import { normalizeSwimStructure } from '../../../../server/utils/swim-structure'

const context = {
  refs: { ftp: 250, lthr: 170, maxHr: 200, thresholdPace: 3.5 },
  fallbackOrder: ['power' as const],
  workoutType: 'Ride'
}

describe('planned repeats', () => {
  it.each(['reps', 'repeat', 'intervals'])('counts %s in duration and load', (alias) => {
    const step = { [alias]: 4, durationSeconds: 300, power: { value: 1, units: '%' } }
    for (const steps of [[step], [{ [alias]: 4, steps: [{ ...step, [alias]: undefined }] }]]) {
      expect(computeStructuredWorkoutMetrics({ steps }, context)).toMatchObject({
        durationSec: 1200,
        tss: 33
      })
    }
  })

  it('counts repeated lengths of a swim group once', () => {
    const swim = normalizeSwimStructure({
      steps: [{ repeat: 2, steps: [{ repeat: 4, distance: 50 }] }]
    }) as any
    expect(swim.steps[0].distance).toBe(400)
  })
})

describe('sets per side', () => {
  const rows = [{ value: '10' }, { value: '10' }, { value: '10' }]

  it.each([
    ['listed sets', { prescriptionMode: 'reps_per_side', setRows: rows }],
    ['a summary', { prescriptionType: 'reps_per_side', sets: 3, reps: '10/side', rest: '90' }]
  ])('counts both sides of %s', (_name, exercise) => {
    expect(computeStrengthExerciseMetrics([exercise])).toMatchObject({ durationSec: 570, tss: 6 })
  })
})
