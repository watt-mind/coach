import {
  isWithinWorkoutLimit,
  WORKOUT_LIMITS,
  type LimitedWorkoutField
} from '../../shared/workout-limits'
import { formatUserDate } from './date'

const MESSAGES: Record<LimitedWorkoutField, string> = {
  durationSec: 'The duration must be between 1 second and 7 days.',
  distanceMeters: 'The distance must be between 0 and 5,000 km.',
  tss: 'The training load must be between 0 and 5,000.',
  trainingLoad: 'The training load must be between 0 and 5,000.',
  calories: 'The calories must be between 0 and 100,000.',
  elevationGain: 'The elevation gain must be between 0 and 100,000 m.',
  rpe: 'The perceived exertion must be between 1 and 10.'
}

type Values = { [field in LimitedWorkoutField]?: number | null }

/**
 * Why entered values of a workout cannot be saved, or null when they can. Forms send every field
 * back, so a value that is `stored` already is no reason, whatever it is.
 */
export function workoutValueError(values: Values, stored: Values = {}): string | null {
  const invalid = (Object.keys(WORKOUT_LIMITS) as LimitedWorkoutField[]).find((field) => {
    const value = values[field]
    if (value === undefined || value === null || value === stored[field]) return false
    return !isWithinWorkoutLimit(field, value)
  })
  return invalid ? MESSAGES[invalid] : null
}

/** Whether a workout would take place after today, in the athlete's calendar. */
export function isFutureWorkoutDay(date: Date, timezone: string, now = new Date()) {
  const day = (value: Date) => formatUserDate(value, timezone, 'yyyy-MM-dd')
  return day(date) > day(now)
}
