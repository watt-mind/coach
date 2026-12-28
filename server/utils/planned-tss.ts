import { sportFamily } from '../../shared/sport-family'
import { strengthSessionTss } from '../../shared/strength-load'

export const WALKING_INTENSITY = 0.4

const roundToOne = (value: number) => Math.round(value * 10) / 10

export const estimateTssFromWorkoutType = (durationMinutes: number, type?: string | null) => {
  const family = sportFamily(type)
  if (family === 'Strength') return strengthSessionTss(durationMinutes * 60)
  if (family === 'Walk' || family === 'Hike')
    return roundToOne((durationMinutes / 60) * WALKING_INTENSITY ** 2 * 100)
  const normalizedType = (type || '').toLowerCase()
  const hourlyTss =
    normalizedType.includes('recovery') || normalizedType.includes('easy')
      ? 30
      : normalizedType.includes('vo2') || normalizedType.includes('anaerobic')
        ? 85
        : normalizedType.includes('threshold') || normalizedType.includes('tempo')
          ? 70
          : 50
  return roundToOne((durationMinutes / 60) * hourlyTss)
}

/** Only for planned workouts: a completed one without a load counts as 0, as in the app. */
export const plannedTss = (workout: {
  tss?: number | null
  durationSec?: number | null
  type?: string | null
}) => {
  if (/^(rest|note)\b/i.test(workout.type || '')) return 0

  if (typeof workout.tss === 'number' && Number.isFinite(workout.tss)) {
    return workout.tss
  }

  if (typeof workout.durationSec === 'number' && workout.durationSec > 0) {
    return estimateTssFromWorkoutType(workout.durationSec / 60, workout.type)
  }

  return 0
}
