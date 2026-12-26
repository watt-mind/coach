/** What can be entered for a workout. Wide enough for a race of several days. */
export const WORKOUT_LIMITS = {
  durationSec: { min: 1, max: 7 * 24 * 3600 },
  distanceMeters: { min: 0, max: 5_000_000 },
  tss: { min: 0, max: 5000 },
  trainingLoad: { min: 0, max: 5000 },
  calories: { min: 0, max: 100_000 },
  elevationGain: { min: 0, max: 100_000 },
  rpe: { min: 1, max: 10 }
} as const

export type LimitedWorkoutField = keyof typeof WORKOUT_LIMITS

export function isWithinWorkoutLimit(field: LimitedWorkoutField, value: number) {
  const { min, max } = WORKOUT_LIMITS[field]
  return Number.isFinite(value) && value >= min && value <= max
}
