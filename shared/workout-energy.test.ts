import { describe, expect, it } from 'vitest'
import { getExerciseCalories, readWorkoutEnergy } from './workout-energy'
import { calculateDailyCalorieBreakdown } from '../server/utils/nutrition-domain/energy'

const profile = { bmr: 1600, ftp: 250, weight: 70 } as any

describe('readWorkoutEnergy', () => {
  it('reads an old WHOOP row as energy burned, not mechanical work', () => {
    const legacy = { source: 'whoop', kilojoules: 2092, calories: null }
    expect(readWorkoutEnergy(legacy)).toEqual({ calories: 500, kilojoules: null })

    const day = calculateDailyCalorieBreakdown(profile, [
      { ...legacy, type: 'Ride', durationHours: 1 }
    ])
    expect(day.activityCalories).toBe(500)
  })

  it.each([
    { calories: 0 },
    { calories: 0, manuallyEditedFields: ['calories'] },
    { calories: null, manuallyEditedFields: ['calories'] }
  ])('keeps cleared WHOOP calories empty (%o)', (cleared) => {
    const workout = { source: 'whoop', kilojoules: 720, ...cleared }
    expect(readWorkoutEnergy(workout)).toEqual({ calories: cleared.calories, kilojoules: null })
    expect(getExerciseCalories(workout)).toBe(0)
  })

  it('leaves other rows alone', () => {
    expect(getExerciseCalories({ source: 'intervals', kilojoules: 840 })).toBe(840)
    expect(getExerciseCalories({ source: 'whoop', kilojoules: 2092, calories: 620 })).toBe(620)
    expect(getExerciseCalories({})).toBe(0)
  })
})
