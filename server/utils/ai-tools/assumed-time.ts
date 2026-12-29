import { formatInTimeZone } from 'date-fns-tz'

/**
 * The moment a tool is called, as a local time with its offset. A call without a time keeps it
 * as `assumed_time`, so that an approval shows it and a later one saves it. `hashToolArgs` leaves
 * that field out, so a repeated call is still the same call.
 */
export function momentOfCall(timezone: string, now: Date = new Date()) {
  try {
    return formatInTimeZone(now, timezone, "yyyy-MM-dd'T'HH:mm:ssXXX")
  } catch {
    return now.toISOString()
  }
}
