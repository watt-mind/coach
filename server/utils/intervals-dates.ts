import { fromZonedTime } from 'date-fns-tz'

const HAS_UTC_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i

/** Whether the athlete's time zone is needed to tell when the activity started. */
export function needsAthleteTimezone(activity: any): boolean {
  const raw = activity?.start_date || activity?.start_date_local
  return typeof raw === 'string' && !HAS_UTC_OFFSET.test(raw)
}

/**
 * When an activity started. A time without offset is a local one: of the activity's time zone,
 * else of the athlete's.
 */
export function parseIntervalsActivityDate(activity: any, athleteTimezone?: string): Date | null {
  const raw = activity?.start_date || activity?.start_date_local
  if (!raw) return null
  if (!needsAthleteTimezone(activity)) {
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? null : date
  }

  for (const timezone of [activity.timezone, athleteTimezone, 'UTC']) {
    if (!timezone) continue
    const date = fromZonedTime(raw, timezone)
    if (!Number.isNaN(date.getTime())) return date
  }
  return null
}
