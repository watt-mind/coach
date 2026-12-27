import { describe, expect, it } from 'vitest'
import {
  buildWorkoutAnalysisData,
  buildWorkoutAnalysisPrompt
} from '../../../../../server/utils/services/workout-analysis-prompt'

describe('workout analysis prompt strength set weights', () => {
  const workout = {
    id: 'w-strength-1',
    title: 'Upper Body',
    type: 'WeightTraining',
    date: new Date('2026-07-10T10:00:00Z'),
    durationSec: 3600,
    exercises: [
      {
        notes: null,
        exercise: { title: 'Bench Press', type: 'weight_reps', primaryMuscle: 'chest' },
        sets: [{ type: 'NORMAL', weight: 185, weightUnit: 'lb', reps: 5, rpe: 8 }]
      }
    ]
  }

  it('converts Liftosaur lb sets to kg before formatting so Pounds athletes are not double-converted', () => {
    const workoutData = buildWorkoutAnalysisData(workout)
    expect(workoutData.exercises[0].sets[0].weight).toBeCloseTo(83.91, 2)

    const promptLbs = buildWorkoutAnalysisPrompt(workoutData, 'UTC', 'Supportive', undefined, {
      weightUnits: 'Pounds'
    })
    expect(promptLbs).toContain('185.0 lbs x 5')
    expect(promptLbs).not.toContain('407.9 lbs')

    const promptKg = buildWorkoutAnalysisPrompt(workoutData, 'UTC', 'Supportive', undefined, {
      weightUnits: 'Kilograms'
    })
    expect(promptKg).toContain('83.9 kg x 5')
    expect(promptKg).not.toContain('185.0 kg')
  })

  it('keeps the weight of an assisted set recorded in pounds', () => {
    const assisted = {
      ...workout,
      exercises: [
        {
          ...workout.exercises[0]!,
          sets: [{ type: 'NORMAL', weight: -25, weightUnit: 'lb', reps: 8 }]
        }
      ]
    }
    const prompt = buildWorkoutAnalysisPrompt(
      buildWorkoutAnalysisData(assisted),
      'UTC',
      'Supportive',
      undefined,
      { weightUnits: 'Pounds' }
    )
    expect(prompt).toContain('-25.0 lbs x 8')
  })
})
