export interface PowerSummaryMetrics {
  averageWatts: number
  maxWatts: number
  normalizedPower: number
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

export function normalizeWattsStream(watts: unknown): number[] {
  if (!Array.isArray(watts)) return []
  const normalized: number[] = []
  for (const value of watts) {
    const parsed = toFiniteNumber(value)
    if (parsed === null) continue
    if (parsed < 0) continue
    normalized.push(parsed)
  }
  return normalized
}

/** A longer gap between two samples is a pause, not a device that records less often. */
const MAX_SAMPLE_SEC = 30

/**
 * One value per second, as the 30-second windows of normalized power expect. Devices that record
 * less often leave several seconds between samples, during which the last value holds.
 */
export function resampleToSeconds(watts: number[], time?: number[] | null): number[] {
  if (!time || time.length !== watts.length) return watts
  return watts.flatMap((value, i) => {
    const seconds = Math.round((time[i + 1] ?? 0) - time[i]!)
    return seconds > 1 && seconds <= MAX_SAMPLE_SEC ? Array<number>(seconds).fill(value) : value
  })
}

/** Sensors report at least this often. In a longer gap nothing was measured. */
const MAX_READING_SEC = 60

/** For how many seconds each sample stands. */
export function sampleSeconds(time: number[]): number[] {
  return time.map((at, i) => {
    const seconds = Math.round((time[i + 1] ?? 0) - at)
    return seconds > 1 && seconds <= MAX_READING_SEC ? seconds : 1
  })
}

/**
 * How much of a workout the power meter measured, taken from the recording itself: the stored
 * streams hold a zero both for coasting and for a missing reading.
 */
export type PowerReadings = {
  /** Time with a reading. Zero watts is one. */
  readingSec: number
  /** Time without a reading in which the athlete stood still. */
  stoppedSec: number
}

/**
 * Whether the power stream tells the load of the whole workout, or the power meter was off for so
 * much of the moving time that another source has to.
 */
export function coversWorkoutWithPower(
  streams: { watts?: unknown; time?: unknown; extrasMeta?: unknown } | null | undefined,
  durationSec?: number | null
): boolean {
  const watts = streams?.watts
  if (!Array.isArray(watts) || watts.length === 0) return false

  const readings = (streams?.extrasMeta as { powerReadings?: PowerReadings } | null | undefined)
    ?.powerReadings
  if (readings) {
    const movingSec = (durationSec || readings.readingSec) - readings.stoppedSec
    return readings.readingSec >= movingSec / 2
  }

  // Other streams don't tell a missing reading from coasting, but no ride coasts for three quarters
  // of its time.
  const time = streams?.time
  const isTimed = Array.isArray(time) && time.length === watts.length
  const seconds = isTimed ? sampleSeconds(time) : watts.map(() => 1)
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
  const poweredSec = sum(seconds.filter((_, i) => Number(watts[i]) > 0))
  return poweredSec >= ((isTimed && durationSec) || sum(seconds)) / 4
}

export function calculateNormalizedPower(wattsArray: number[]): number {
  if (wattsArray.length < 30) {
    const avg = wattsArray.reduce((sum, w) => sum + w, 0) / wattsArray.length
    return avg
  }

  const rolling30s: number[] = []
  for (let i = 0; i <= wattsArray.length - 30; i++) {
    const avg30s = wattsArray.slice(i, i + 30).reduce((sum, w) => sum + w, 0) / 30
    rolling30s.push(avg30s)
  }

  const fourthPowerMean =
    rolling30s.reduce((sum, value) => sum + Math.pow(value, 4), 0) / rolling30s.length
  return Math.pow(fourthPowerMean, 0.25)
}

export function summarizePowerFromWatts(watts: unknown): PowerSummaryMetrics | null {
  const values = normalizeWattsStream(watts)
  if (values.length === 0) return null

  const avg = values.reduce((sum, w) => sum + w, 0) / values.length
  const max = values.reduce((currentMax, w) => Math.max(currentMax, w), 0)
  const np = calculateNormalizedPower(values)

  const averageWatts = Math.round(avg)
  const maxWatts = Math.round(max)
  const normalizedPower = Math.round(np)

  if (averageWatts <= 0 && maxWatts <= 0 && normalizedPower <= 0) {
    return null
  }

  return {
    averageWatts,
    maxWatts,
    normalizedPower
  }
}
