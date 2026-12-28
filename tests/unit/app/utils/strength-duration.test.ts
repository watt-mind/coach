import { describe, expect, it } from 'vitest'
import { summarizeStrengthBlocks } from '../../../../app/utils/strengthWorkout'
import { computeStrengthExerciseMetrics } from '../../../../server/utils/structured-workout-persistence'

describe('the estimated duration of strength sets', () => {
  const step = (prescriptionMode: string, defaultRest: string, count: number, row: object) => ({
    prescriptionMode,
    defaultRest,
    setRows: Array.from({ length: count }, () => row)
  })

  it.each([
    ['no rest', step('reps', '0s', 3, { value: '10' }), 150],
    ['no rest after one set', step('reps', '30', 1, { value: '10', restOverride: '0' }), 50],
    ['a carry', step('distance_meters', '30', 1, { value: '100' }), 97],
    ['a rest as a clock', step('reps', '1:30', 1, { value: '10' }), 140],
    ['a hold with a rest', step('duration', '15', 2, { value: '30' }), 90]
  ])('is the same in the editor and when saved: %s', (_name, exercise, seconds) => {
    expect(summarizeStrengthBlocks([{ steps: [exercise] }] as any).durationSec).toBe(seconds)
    expect(computeStrengthExerciseMetrics([exercise]).durationSec).toBe(seconds)
  })

  it('counts nothing for an exercise without sets', () => {
    const blocks = [{ steps: [step('reps', '', 0, {})] }]
    expect(summarizeStrengthBlocks(blocks as any).durationSec).toBe(0)
  })
})
