import {
  isPossibleSpeed,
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

const SPEED_MESSAGE = 'The distance is too long for this duration. Check both values.'

type Values = { [field in LimitedWorkoutField]?: number | null } & { type?: string | null }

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
  if (invalid) return MESSAGES[invalid]

  const isChanged = (['durationSec', 'distanceMeters'] as const).some(
    (field) => values[field] !== undefined && values[field] !== stored[field]
  )
  const { type, distanceMeters, durationSec } = {
    type: values.type ?? stored.type,
    distanceMeters:
      values.distanceMeters === undefined ? stored.distanceMeters : values.distanceMeters,
    durationSec: values.durationSec ?? stored.durationSec
  }
  return isChanged && !isPossibleSpeed(type, distanceMeters, durationSec) ? SPEED_MESSAGE : null
}

/** Whether a workout would take place after today, in the athlete's calendar. */
export function isFutureWorkoutDay(date: Date, timezone: string, now = new Date()) {
  const day = (value: Date) => formatUserDate(value, timezone, 'yyyy-MM-dd')
  // UTC is also what athletes without a time zone get. Their today can already be the next day, so
  // only a day that has begun nowhere is refused.
  const today = formatUserDate(
    now,
    timezone === 'UTC' ? 'Pacific/Kiritimati' : timezone,
    'yyyy-MM-dd'
  )
  return day(date) > today
}
