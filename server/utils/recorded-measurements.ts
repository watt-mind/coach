import { formatDateUTC, formatUserDate } from './date'

// A wellness record names a day at UTC midnight, which starts up to 14 hours early east of UTC.
const WELLNESS_DAY_LEAD_MS = 14 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const CLOCK_SKEW_MS = 5 * 60 * 1000

/** Leaves out measurements dated ahead: they are not the current value until their time. */
export function recordedByNow(now: Date = new Date()) {
  return {
    OR: [
      { recordedAt: { lte: new Date(now.getTime() + CLOCK_SKEW_MS) } },
      {
        sourceRefType: 'wellness',
        recordedAt: { lte: new Date(now.getTime() + WELLNESS_DAY_LEAD_MS) }
      }
    ]
  }
}

export function isRecordedByNow(
  entry: { recordedAt: Date; sourceRefType?: string | null },
  now: Date = new Date()
) {
  const lead = entry.sourceRefType === 'wellness' ? WELLNESS_DAY_LEAD_MS : CLOCK_SKEW_MS
  return entry.recordedAt.getTime() <= now.getTime() + lead
}

type DatedMeasurement = { recordedAt: Date; sourceRefType?: string | null }

/**
 * Whether `a` is the newer measurement. A wellness record names a calendar day, so its timestamp
 * does not compare with a time of day: the later day of the athlete wins, and within one day the
 * measurement with a time.
 */
export function isLaterMeasurement(a: DatedMeasurement, b: DatedMeasurement, timezone: string) {
  // This far apart the days can't be out of order. Finding a local day is slow for a whole history.
  const gap = a.recordedAt.getTime() - b.recordedAt.getTime()
  if (Math.abs(gap) >= 2 * DAY_MS) return gap > 0

  const day = (entry: DatedMeasurement) =>
    entry.sourceRefType === 'wellness'
      ? formatDateUTC(entry.recordedAt)
      : formatUserDate(entry.recordedAt, timezone)
  if (day(a) !== day(b)) return day(a) > day(b)
  const isDayRecord = a.sourceRefType === 'wellness'
  if (isDayRecord !== (b.sourceRefType === 'wellness')) return !isDayRecord
  return a.recordedAt > b.recordedAt
}
