import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'

/** The hour a session without a start time is simulated at. */
export const DEFAULT_WORKOUT_START_HOUR = 10
/** The same as HH:mm, for services that need a time. Never saved as the time of the workout. */
export const DEFAULT_WORKOUT_START_TIME = `${DEFAULT_WORKOUT_START_HOUR}:00`

export function getWorkoutDate(workout: any, timezone: string): number {
  const d = new Date(workout.date)
  if (isNaN(d.getTime())) {
    return 0
  }

  // Planned rows have a `completed` field, Workout rows don't. Any other row happened, so its
  // timestamp is trusted. Midnight UTC can also be a date without a time: it is an instant only on
  // a row that happened, has no other start time, and where it is not midnight for the athlete.
  const isPlanned =
    workout.source === 'planned' || workout.completed === false || workout.completed === null
  const isCompleted = workout.status === 'completed' || !isPlanned
  const hasTime = d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0

  const isInstant =
    hasTime ||
    (workout.completed === undefined &&
      !workout.startTime &&
      formatInTimeZone(d, timezone, 'HH:mm') !== '00:00')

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

  const dateStr = d.toISOString().split('T')[0]
  const hh = String(h).padStart(2, '0')
  const mm = String(m).padStart(2, '0')

  try {
    return fromZonedTime(`${dateStr}T${hh}:${mm}:00`, timezone).getTime()
  } catch {
    return new Date(`${dateStr}T${hh}:${mm}:00Z`).getTime()
  }
}
