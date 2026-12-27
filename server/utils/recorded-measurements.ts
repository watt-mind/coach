import { formatDateUTC, formatUserDate, getUserLocalDate } from './date'

const CLOCK_SKEW_MS = 5 * 60 * 1000

/**
 * Leaves out measurements dated ahead: they are not the current value until their time. A wellness
 * record names a calendar day at UTC midnight, so it counts once the athlete reaches that day.
 */
export function recordedByNow(timezone: string, now: Date = new Date()) {
  const tomorrow = new Date(getUserLocalDate(timezone, now).getTime() + 86_400_000)
  return {
    OR: [
      {
        OR: [{ sourceRefType: null }, { sourceRefType: { not: 'wellness' } }],
        recordedAt: { lte: new Date(now.getTime() + CLOCK_SKEW_MS) }
      },
      { sourceRefType: 'wellness', recordedAt: { lt: tomorrow } }
    ]
  }
}

export function isRecordedByNow(
  entry: { recordedAt: Date; sourceRefType?: string | null },
  timezone: string,
  now: Date = new Date()
) {
  return entry.sourceRefType === 'wellness'
    ? formatDateUTC(entry.recordedAt) <= formatUserDate(now, timezone)
    : entry.recordedAt.getTime() <= now.getTime() + CLOCK_SKEW_MS
}

type DatedMeasurement = { recordedAt: Date; sourceRefType?: string | null }

/**
 * Whether `a` is the newer measurement. A wellness record names a calendar day, so its timestamp
 * does not compare with a time of day: the later day of the athlete wins, and within one day the
 * measurement with a time.
 */
export function isLaterMeasurement(a: DatedMeasurement, b: DatedMeasurement, timezone: string) {
  const day = (entry: DatedMeasurement) =>
    entry.sourceRefType === 'wellness'
      ? formatDateUTC(entry.recordedAt)
      : formatUserDate(entry.recordedAt, timezone)
  if (day(a) !== day(b)) return day(a) > day(b)
  const isDayRecord = a.sourceRefType === 'wellness'
  if (isDayRecord !== (b.sourceRefType === 'wellness')) return !isDayRecord
  return a.recordedAt > b.recordedAt
}
