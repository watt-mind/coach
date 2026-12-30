import { normalizeWorkoutSport } from './workout-support-matrix'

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

/** Average speeds in km/h that nobody reaches, so that only a slip of the pen is refused. */
const MAX_AVERAGE_KMH = { ride: 120, run: 45, swim: 12, strength: 300, other: 300 } as const

/** Whether an entered distance can be covered in the entered time. */
export function isPossibleSpeed(
  type: string | null | undefined,
  distanceMeters: number | null | undefined,
  durationSec: number | null | undefined
) {
  if (!(Number(distanceMeters) > 0) || !(Number(durationSec) > 0)) return true
  const kmh = (Number(distanceMeters) / Number(durationSec)) * 3.6
  return kmh <= MAX_AVERAGE_KMH[normalizeWorkoutSport(type)]
}

/**
 * Climbing in metres per hour that no recording reaches. Skiers and riders can take a lift. Short activities can start with a jump of the barometer, so the first 500 m are free.
 */
const MAX_CLIMB_PER_HOUR = {
  ride: 5000,
  run: 3000,
  swim: 5000,
  strength: 5000,
  other: 5000
} as const

/** Whether an imported climb fits the time. Without a time only the general limit counts. */
export function isPossibleClimb(
  type: string | null | undefined,
  elevationGain: number,
  durationSec: number | null | undefined
) {
  if (!isWithinWorkoutLimit('elevationGain', elevationGain)) return false
  if (!(Number(durationSec) > 0)) return true
  const perHour = MAX_CLIMB_PER_HOUR[normalizeWorkoutSport(type)]
  return elevationGain <= Math.max(500, (Number(durationSec) / 3600) * perHour)
}
