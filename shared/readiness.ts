/**
 * Stored readiness has two scales. The imports from Intervals (except HRV4Training), Garmin, Oura
 * and Ultrahuman write 1-10. The edit form, the API and HRV4Training write 0-100.
 * `readinessOutOf` is the one place that tells them apart; every reader goes through it.
 */
export type ReadinessScale = 10 | 100

/** The stored row, with the athlete's setting next to it. */
export type ReadinessOrigin = {
  /** The row's write history. It tells who wrote the readiness; `lastSource` may have written another field. */
  history?: unknown
  lastSource?: string | null
  /** The athlete's Intervals.icu readiness scale, where it is known */
  readinessScale?: string | null
  /** The scale as the server decided it, for clients that do not get the history */
  readinessOutOf?: ReadinessScale | null
}

const TEN_POINT_SOURCES = ['garmin', 'oura', 'ultrahuman']
/** The edit form and the API, also for health data that our own app uploads. */
const PERCENT_SOURCES = ['manual', 'manual_edit', 'healthkit', 'health_connect']

function writesPercent(source: string) {
  return PERCENT_SOURCES.includes(source) || source.startsWith('oauth:')
}

function lastReadinessWrite(history: unknown) {
  if (!Array.isArray(history)) return null
  const write = history.findLast(
    (entry) =>
      entry?.changes?.readiness ||
      // A creation names its fields only when the athlete made it.
      (entry?.changes === 'created' && (entry.changedFields?.includes('readiness') ?? true))
  )
  return write ?? null
}

export function readinessScaleForSource(source: string, scale?: string | null): ReadinessScale {
  if (writesPercent(source)) return 100
  if (TEN_POINT_SOURCES.includes(source)) return 10
  return scale === 'HRV4TRAINING' ? 100 : 10
}

/** What a stored readiness is out of. */
export function readinessOutOf(value: number, origin: ReadinessOrigin = {}): ReadinessScale {
  if (value > 10) return 100
  if (origin.readinessOutOf) return origin.readinessOutOf
  const write = lastReadinessWrite(origin.history)
  // Imports record the scale they used, which the current setting may no longer be.
  if (write?.readinessOutOf) return write.readinessOutOf
  if (write?.source) return readinessScaleForSource(write.source, origin.readinessScale)
  if (TEN_POINT_SOURCES.includes(origin.lastSource ?? '')) return 10
  return origin.readinessScale === 'HRV4TRAINING' ? 100 : 10
}

export function readinessPercent(value: number, origin: ReadinessOrigin = {}) {
  return readinessOutOf(value, origin) === 100 ? value : value * 10
}

export function formatReadiness(value: number, origin: ReadinessOrigin = {}) {
  return readinessOutOf(value, origin) === 100 ? `${value}%` : `${value}/10`
}

export function getReadinessScore(
  wellness:
    (ReadinessOrigin & { readiness?: number | null; recoveryScore?: number | null }) | undefined,
  readinessScale: string | null | undefined
) {
  const { readiness, recoveryScore } = wellness ?? {}
  if (typeof readiness === 'number' && Number.isFinite(readiness)) {
    const percent = readinessPercent(readiness, { ...wellness, readinessScale })
    return Math.max(0, Math.min(100, percent))
  }

  if (typeof recoveryScore === 'number' && Number.isFinite(recoveryScore)) {
    return Math.max(0, Math.min(100, recoveryScore))
  }

  return null
}

export function getReadinessStatus(score: number | null) {
  if (score === null) return 'Unknown'
  if (score >= 80) return 'High'
  if (score >= 60) return 'Moderate'
  if (score >= 40) return 'Strained'
  return 'Low'
}
