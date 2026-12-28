import { getStartOfLocalDateUTC } from '../../../shared/local-day'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { mayLackStartTime } from '../../../shared/undated-start'

/** The hour a session without a start time is simulated at. */
export const DEFAULT_WORKOUT_START_HOUR = 10
/** The same as HH:mm, for services that need a time. Never saved as the time of the workout. */
export const DEFAULT_WORKOUT_START_TIME = `${DEFAULT_WORKOUT_START_HOUR}:00`

/** For a session that says nothing about its intensity: an easy one. */
export const DEFAULT_WORKOUT_INTENSITY = 0.6

export function getWorkoutDate(workout: any, timezone: string): number {
  const d = new Date(workout.date)
  if (isNaN(d.getTime())) {
    return 0
  }

  // Planned rows have a `completed` field, Workout rows don't. Any other row happened, so its
  // timestamp is trusted. Midnight UTC on a planned row is a date without a time, and it can be one
  // on an old hand-made row where it is midnight for the athlete too.
  const isPlanned =
    workout.source === 'planned' || workout.completed === false || workout.completed === null
  const isCompleted = workout.status === 'completed' || !isPlanned
  const hasTime = d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0

  const isInstant =
    hasTime ||
    (workout.completed === undefined &&
      !workout.startTime &&
      !(mayLackStartTime(workout) && formatInTimeZone(d, timezone, 'HH:mm') === '00:00'))

  if (isCompleted && isInstant) {
    return d.getTime()
  }

  if (workout.startTime) {
    if (
      workout.startTime instanceof Date ||
      (typeof workout.startTime === 'string' && workout.startTime.includes('T'))
    ) {
      const sd = new Date(workout.startTime)
      if (!isNaN(sd.getTime())) return sd.getTime()
    }
  }

  let h = DEFAULT_WORKOUT_START_HOUR
  let m = 0

  if (workout.startTime) {
    if (typeof workout.startTime === 'string' && workout.startTime.includes(':')) {
      const [sh, sm] = workout.startTime.split(':').map(Number)
      h = sh || 0
      m = sm || 0
    }
  }

  const dateStr = d.toISOString().slice(0, 10)
  const hh = String(h).padStart(2, '0')
  const mm = String(m).padStart(2, '0')

  try {
    const start = fromZonedTime(`${dateStr}T${hh}:${mm}:00`, timezone).getTime()
    return isCompleted
      ? start
      : Math.max(start, getStartOfLocalDateUTC(timezone, dateStr).getTime())
  } catch {
    return new Date(`${dateStr}T${hh}:${mm}:00Z`).getTime()
  }
}
