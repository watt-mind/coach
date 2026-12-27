import { formatDateUTC, formatUserDate, getUserLocalDate } from './date'
import { isAthleteWrite } from './wellness-edits'

const DAY_MS = 24 * 60 * 60 * 1000
const CLOCK_SKEW_MS = 5 * 60 * 1000

/** Until when measurements count: a wellness record names a day, so it counts from that day on. */
export function measurementCutoffs(timezone: string, now: Date = new Date()) {
  return {
    instant: new Date(now.getTime() + CLOCK_SKEW_MS),
    tomorrow: new Date(getUserLocalDate(timezone, now).getTime() + DAY_MS)
  }
}

/**
 * Leaves out measurements dated ahead: they are not the current value until their time. A wellness
 * record names a calendar day at UTC midnight, so it counts once the athlete reaches that day.
 */
export function recordedByNow(timezone: string, now: Date = new Date()) {
  const { instant, tomorrow } = measurementCutoffs(timezone, now)
  return {
    OR: [
      {
        OR: [{ sourceRefType: null }, { sourceRefType: { not: 'wellness' } }],
        recordedAt: { lte: instant }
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

type DatedMeasurement = { recordedAt: Date; sourceRefType?: string | null; source?: string }

/**
 * Whether `a` is the newer measurement. A wellness record names a calendar day, so its timestamp
 * does not compare with a time of day: the later day of the athlete wins, and within one day the
 * measurement with a time. Of two records of one day, the athlete's own replaces a synced one.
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
  if (isDayRecord && a.recordedAt.getTime() === b.recordedAt.getTime()) {
    return isAthleteWrite(a.source ?? '') && !isAthleteWrite(b.source ?? '')
  }
  return a.recordedAt > b.recordedAt
}

export function buildSourceWhereFilter(preferredSource: string) {
  if (preferredSource === 'profile') {
    return { in: ['profile', 'profile_manual', 'profile_locked'] }
  }
  if (preferredSource === 'manual') {
    return { in: ['manual', 'manual_measurement', 'manual_edit'] }
  }
  if (preferredSource === 'oauth') {
    return { startsWith: 'oauth:' }
  }
  if (preferredSource === 'unknown') {
    return { in: ['unknown', ''] }
  }
  return preferredSource
}
