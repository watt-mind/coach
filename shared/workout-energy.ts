export interface WorkoutEnergyFields {
  source?: string | null
  calories?: number | null
  kilojoules?: number | null
}

/**
 * The energy of a stored workout: `calories` burned and `kilojoules` of mechanical work.
 *
 * Old WHOOP rows hold the energy burned, in kJ, as `kilojoules` and no calories.
 */
export function readWorkoutEnergy(workout: WorkoutEnergyFields) {
  const calories = workout.calories ?? null
  const kilojoules = workout.kilojoules ?? null

  if (String(workout.source || '').toLowerCase() === 'whoop' && kilojoules && !calories) {
    return { calories: Math.round(kilojoules / 4.184), kilojoules: null }
  }

  return { calories, kilojoules }
}

/**
 * What a session cost the athlete in kcal, or 0 when nothing was recorded.
 *
 * Without reported calories, 1 kJ of mechanical work counts as 1 kcal: at roughly 25% gross
 * efficiency that and the 4.184 kJ per kcal very nearly cancel.
 */
export function getExerciseCalories(workout: WorkoutEnergyFields): number {
  const { calories, kilojoules } = readWorkoutEnergy(workout)
  if (Number(calories) > 0) return Number(calories)
  return Number(kilojoules) > 0 ? Number(kilojoules) : 0
}
