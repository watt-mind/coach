import type { PowerGap } from '../../shared/power-gaps'
import {
  estimatePauseGapSeconds,
  sampleCadenceSeconds,
  sampleCoverageSeconds
} from '../../shared/sample-clock'
import { replaceImplausiblePower } from './stream-plausibility'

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

/** The usable power as one value per second, without a `time` one value per sample. */
export function normalizeWattsStream(watts: unknown, time?: unknown): number[] {
  if (!Array.isArray(watts)) return []
  const isTimed = Array.isArray(time) && time.length === watts.length
  // A missing reading keeps its time until the end, so that the one before it doesn't fill the gap.
  const readings = watts.map((value) => {
    const parsed = toFiniteNumber(value)
    return parsed === null || parsed < 0 ? NaN : parsed
  })
  return powerPerSecond(readings, isTimed ? time : null).filter(Number.isFinite)
}

/** A longer gap between two samples is a pause, not a device that records less often. */
const MAX_SAMPLE_SEC = 30

/** Smart recording leaves fewer seconds than this between most samples. */
const MAX_SMART_RECORDING_SEC = 15

/** Whether the device records at a slow fixed interval, such as once a minute. */
export function isSlowRecording(time: number[]): boolean {
  return sampleCadenceSeconds(time) > MAX_SMART_RECORDING_SEC
}

/** Also keeps a broken clock from filling hours with one reading. */
const MAX_SLOW_SAMPLE_SEC = 600

/** After how many seconds a gap is a pause: `usual`, or longer for a device that records rarely. */
function maxSampleSeconds(time: number[], usual: number): number {
  if (!isSlowRecording(time)) return usual
  return Math.max(usual, Math.min(MAX_SLOW_SAMPLE_SEC, estimatePauseGapSeconds(time)))
}

/** Whether nearly all samples outside pauses are one slow interval apart. */
export function isFixedSlowRate(time: number[]): boolean {
  if (!isSlowRecording(time)) return false
  const step = sampleCadenceSeconds(time)
  const pauseAfter = estimatePauseGapSeconds(time)
  let gaps = 0
  let regular = 0
  for (let i = 1; i < time.length; i++) {
    const gap = time[i]! - time[i - 1]!
    if (!(gap > 0 && gap <= pauseAfter)) continue
    gaps++
    if (Math.abs(gap - step) <= 1) regular++
  }
  return step <= MAX_SLOW_SAMPLE_SEC && gaps > 1 && regular >= gaps * 0.9
}

/**
 * The seconds each sample of a slow fixed-rate recording stands for, by the clock that zone times
 * use: the time since the previous sample, one interval for the first and after a pause. So the
 * last reading and those next to a pause count as much as the others. Null for other recordings.
 */
function fixedRateSeconds(time: number[]): number[] | null {
  if (!isFixedSlowRate(time)) return null
  const step = sampleCadenceSeconds(time)
  return sampleCoverageSeconds(time).map((covered) =>
    Math.round(covered > MAX_SLOW_SAMPLE_SEC ? step : covered)
  )
}

/**
 * One value per second, as the 30-second windows of normalized power expect. Devices that record
 * less often leave several seconds between samples, during which the last value holds.
 */
export function resampleToSeconds(watts: number[], time?: number[] | null): number[] {
  if (!time || time.length !== watts.length) return watts

  const fixed = fixedRateSeconds(time)
  if (fixed) return watts.flatMap((value, i) => Array<number>(fixed[i]!).fill(value))

  const n = watts.length
  const maxSeconds = maxSampleSeconds(time, MAX_SAMPLE_SEC)
  let totalLength = 0
  let needsExpansion = false
  for (let i = 0; i < n; i++) {
    const seconds = Math.round((time[i + 1] ?? 0) - time[i]!)
    if (seconds > 1 && seconds <= maxSeconds) {
      needsExpansion = true
      totalLength += seconds
    } else {
      totalLength += 1
    }
  }
  if (!needsExpansion) return watts

  const out = new Array<number>(totalLength)
  let pos = 0
  for (let i = 0; i < n; i++) {
    const value = watts[i]!
    const seconds = Math.round((time[i + 1] ?? 0) - time[i]!)
    if (seconds > 1 && seconds <= maxSeconds) {
      for (let j = 0; j < seconds; j++) out[pos++] = value
    } else {
      out[pos++] = value
    }
  }
  return out
}

/** The power of a recording for normalized power: one value per second, without sensor errors. */
export function powerPerSecond(watts: number[], time?: number[] | null): number[] {
  return resampleToSeconds(replaceImplausiblePower(watts), time)
}

/** Most sensors report at least this often. In a longer gap nothing was measured. */
const MAX_READING_SEC = 60

/** For how many seconds each sample stands. */
export function sampleSeconds(time: number[]): number[] {
  const fixed = fixedRateSeconds(time)
  if (fixed) return fixed
  const maxSeconds = maxSampleSeconds(time, MAX_READING_SEC)
  return time.map((at, i) => {
    const seconds = Math.round((time[i + 1] ?? 0) - at)
    return seconds > 1 && seconds <= maxSeconds ? seconds : 1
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
  /**
   * Other short times without a reading and without pedalling: some meters go silent then. Missing
   * on rows from before it was measured.
   */
  coastingSec?: number
  /** Longer times without any reading, see `measuredPower`. */
  gaps?: PowerGap[]
}

/** Longer without any power, a ride is taken for one whose meter was off, not for a descent. */
export const MAX_COASTING_SEC = 10 * 60

/** Nobody holds exactly the same cadence for longer; a sensor that sticks does. */
const MAX_STEADY_CADENCE_SEC = 60

/** For each sample, whether the cadence shows that the athlete pedals. */
function findPedalling(cadence: any[], seconds: number[]): boolean[] {
  const pedalling: boolean[] = []
  for (let start = 0; start < cadence.length;) {
    let end = start
    let steadySec = 0
    while (end < cadence.length && cadence[end] === cadence[start]) steadySec += seconds[end++]!
    const isPedalling = cadence[start] > 0 && steadySec <= MAX_STEADY_CADENCE_SEC
    while (start < end) pedalling[start++] = isPedalling
  }
  return pedalling
}

/**
 * Whether the power stream tells the load of the whole workout, or the power meter was off for so
 * much of the moving time that another source has to.
 */
export function coversWorkoutWithPower(
  streams:
    { watts?: unknown; time?: unknown; cadence?: unknown; extrasMeta?: unknown } | null | undefined,
  durationSec?: number | null
): boolean {
  const watts = streams?.watts
  if (!Array.isArray(watts) || watts.length === 0) return false

  const time = streams?.time
  const isTimed = Array.isArray(time) && time.length === watts.length
  const seconds = isTimed ? sampleSeconds(time) : watts.map(() => 1)
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
  const streamSec = (isTimed && durationSec) || sum(seconds)

  // Nobody pedals for long without power, so these zeros are missing readings. Short ones are
  // normal: cadence sensors lag behind.
  const cadence = streams?.cadence
  const pedalling =
    Array.isArray(cadence) && cadence.length === watts.length ? findPedalling(cadence, seconds) : []
  const isMissing = (i: number) => !!pedalling[i] && !(Number(watts[i]) > 0)
  if (sum(seconds.filter((_, i) => isMissing(i))) > streamSec / 4) return false

  const readings = (streams?.extrasMeta as { powerReadings?: PowerReadings } | null | undefined)
    ?.powerReadings
  if (readings) {
    const { readingSec, stoppedSec, coastingSec } = readings
    const totalSec = durationSec || readingSec
    const movingSec = totalSec - stoppedSec
    if (coastingSec === undefined) return readingSec >= movingSec / 2
    // The load counts for the whole duration, so little of it may be left without an explanation.
    const knownSec = readingSec + stoppedSec + coastingSec
    return knownSec >= (totalSec * 3) / 4 && readingSec >= movingSec / 4
  }

  // Other streams don't tell a missing reading from coasting. But descents have short stretches of
  // pedalling, and a meter that is off has none.
  let measuredSec = 0
  let silentSec = 0
  let missingSec = 0
  const endSilence = () => {
    if (silentSec < MAX_COASTING_SEC) measuredSec += silentSec - missingSec
    silentSec = 0
    missingSec = 0
  }
  watts.forEach((value, i) => {
    if (!(Number(value) > 0)) {
      silentSec += seconds[i]!
      if (isMissing(i)) missingSec += seconds[i]!
      return
    }
    endSilence()
    measuredSec += seconds[i]!
  })
  // A last stretch of coasting counts too, but not when nothing was measured at all.
  if (measuredSec > 0) endSilence()
  return measuredSec > 0 && measuredSec >= streamSec / 2
}

export function calculateNormalizedPower(wattsArray: number[]): number {
  const n = wattsArray.length
  if (n < 30) {
    const avg = wattsArray.reduce((sum, w) => sum + w, 0) / n
    return avg
  }

  let windowSum = 0
  for (let i = 0; i < 30; i++) {
    windowSum += wattsArray[i]!
  }

  const windowCount = n - 29
  let fourthPowerSum = 0

  for (let i = 0; i < windowCount; i++) {
    let sum = windowSum
    // Recompute directly if a non-finite element entered/exited the running window
    // so NaN/Infinity never poisons subsequent valid windows.
    if (!Number.isFinite(sum)) {
      sum = 0
      for (let j = 0; j < 30; j++) sum += wattsArray[i + j]!
      windowSum = sum
    }
    const avg30s = sum / 30
    const sq = avg30s * avg30s
    fourthPowerSum += sq * sq

    if (i + 30 < n) {
      windowSum += wattsArray[i + 30]! - wattsArray[i]!
    }
  }

  return Math.pow(fourthPowerSum / windowCount, 0.25)
}

export function summarizePowerFromWatts(
  watts: unknown,
  time?: unknown
): PowerSummaryMetrics | null {
  const values = normalizeWattsStream(watts, time)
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

type PowerValue = 'ftp' | 'normalizedPower' | 'intensity'

/** What a load from power was worked out with, for the columns of a workout that are still empty. */
export function missingPowerValues(
  workout: Record<PowerValue, number | null>,
  {
    normalizedPower,
    intensity,
    ftp
  }: { normalizedPower: number; intensity: number; ftp: number | null }
): Partial<Record<PowerValue, number>> {
  return {
    ...(!workout.ftp && ftp && { ftp }),
    ...(!workout.normalizedPower && { normalizedPower: Math.round(normalizedPower) }),
    ...(!workout.intensity && { intensity: Math.round(intensity * 10000) / 10000 })
  }
}

/** An hour at threshold is 100. This much, 1.7 times the threshold power, nobody holds for long. */
const MAX_POWER_TSS_PER_HOUR = 300
/** Less than this is always possible, because a short workout can be all-out. */
const POWER_TSS_ALWAYS_POSSIBLE = 100

/** Longer recordings are mostly a device left running, and no event asks for more in total. */
export const MAX_LOAD_HOURS = 24

/**
 * Whether a load is more than anyone can reach in that time, so that something behind it must be
 * wrong, such as a threshold power of 50 W. An unknown time counts as the longest.
 */
export function isImplausibleLoad(tss: number, durationSeconds: number): boolean {
  return isAbove(tss, durationSeconds, MAX_POWER_TSS_PER_HOUR)
}

function isAbove(load: number, durationSeconds: number, maxPerHour: number): boolean {
  const hours = Math.min(durationSeconds / 3600 || MAX_LOAD_HOURS, MAX_LOAD_HOURS)
  return load > Math.max(POWER_TSS_ALWAYS_POSSIBLE, hours * maxPerHour)
}

const MAX_EFFORT_SCORE_PER_HOUR = 150

/**
 * Whether Strava's effort score is too high to stand for a training load. It comes from the heart
 * rate zones in Strava, which can be set too low, and it weighs hard efforts more than a load does:
 * nobody holds a load above about 110 per hour for long.
 */
export function isImplausibleEffortScore(score: number, durationSeconds: number): boolean {
  return isAbove(score, durationSeconds, MAX_EFFORT_SCORE_PER_HOUR)
}

/** Which loads of a workout from Strava are such an effort score. */
export function refusedEffortFields(workout: {
  source: string
  durationSec: number
  tss: number | null
  trimp: number | null
}): ('tss' | 'trimp')[] {
  const { source, durationSec, tss, trimp } = workout
  if (source !== 'strava' || !trimp || !isImplausibleEffortScore(trimp, durationSec)) return []
  return tss !== null && Math.round(tss) === trimp ? ['tss', 'trimp'] : ['trimp']
}
