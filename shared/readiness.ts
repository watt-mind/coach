/**
 * Stored readiness has two scales. The imports from Intervals (except HRV4Training), Garmin, Oura
 * and Ultrahuman write 1-10. The edit form, the API and HRV4Training write 0-100.
 */
type ReadinessOrigin = {
  /** The athlete's Intervals.icu readiness scale, where it is known */
  readinessScale?: string | null
  lastSource?: string | null
}

const TEN_POINT_SOURCES = ['garmin', 'oura', 'ultrahuman']

// A value up to 10 is read as out of 10, unless the athlete's HRV4Training scale says otherwise.
function isPercentage(value: number, { readinessScale, lastSource }: ReadinessOrigin) {
  return (
    value > 10 || (readinessScale === 'HRV4TRAINING' && !TEN_POINT_SOURCES.includes(lastSource!))
  )
}

export function readinessPercent(value: number, origin: ReadinessOrigin = {}) {
  return isPercentage(value, origin) ? value : value * 10
}

export function formatReadiness(value: number, origin: ReadinessOrigin = {}) {
  return isPercentage(value, origin) ? `${value}%` : `${value}/10`
}
