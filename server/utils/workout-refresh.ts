/**
 * The rule for a file that replaces the one of a stored workout: a stream in the new file takes the
 * place of the stored one together with its summary values, and a stream it lacks stays as it is,
 * summary values included. Health platforms leave out what the athlete no longer shares.
 */

import { measuredAltitude } from '../../shared/altitude-gaps'

type Series = Record<string, unknown>

/** They count up or hold between two samples; every other stream is a reading of its moment. */
const HELD_STREAMS = new Set(['distance', 'altitude', 'latlng', 'grade'])
const SERIES = [
  'distance',
  'velocity',
  'heartrate',
  'cadence',
  'watts',
  'altitude',
  'latlng',
  'grade',
  'moving',
  'temp',
  'torque',
  'leftRightBalance',
  'hrv',
  'respiration',
  'targetPower'
]
/**
 * How long a reading holds: a much longer gap than usual between two samples is a pause, or a sensor
 * that was off. A few samples can't tell which gap is usual, so there is a limit, the same as in the
 * mobile app. A watch can take the heart rate only every few minutes.
 */
const MIN_MAX_SAMPLE_SEC = 30
const MAX_SAMPLE_SEC = 60
const MAX_HEART_RATE_SAMPLE_SEC = 600

function maxSampleSec(times: number[], limit: number) {
  const gaps = times.slice(1).map((time, i) => time - times[i]!)
  const usual = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0
  return Math.min(limit, Math.max(MIN_MAX_SAMPLE_SEC, 2 * usual))
}

const SUMMARY_FIELDS = {
  heartrate: ['averageHr', 'maxHr'],
  watts: ['averageWatts', 'maxWatts', 'normalizedPower'],
  cadence: ['averageCadence', 'maxCadence'],
  velocity: ['averageSpeed'],
  distance: ['distanceMeters'],
  altitude: ['elevationGain'],
  temp: ['avgTemp']
} as const

const hasSamples = (series: unknown): series is unknown[] =>
  Array.isArray(series) && series.length > 0

/** With a distance or speed that nothing measured, all of these are zero in every sample. */
const NEEDS_VALUES = new Set(['distance', 'velocity', 'grade', 'moving'])

/** They come from the same measurement. */
const DISTANCE_STREAMS = new Set(['distance', 'velocity'])

const isRecorded = (name: string, series: unknown): series is unknown[] =>
  hasSamples(series) && (!NEEDS_VALUES.has(name) || series.some((value) => Number(value)))

/** The share of the workout during which the distance grows. */
function movingShare({ distance, time }: Series) {
  if (!hasSamples(distance) || !hasSamples(time)) return 0
  const times = time.map(Number)
  const span = times.at(-1)! - times[0]!
  const moving = times.reduce(
    (sum, at, i) =>
      i > 0 && Number(distance[i]) > Number(distance[i - 1]) ? sum + at - times[i - 1]! : sum,
    0
  )
  return span > 0 ? moving / span : 0
}

/**
 * Without a route the distance is worked out from the speed, which may cover a few minutes only.
 * Such a distance does not replace one that covers much more of the workout.
 */
const coversLessDistance = (next: Series, stored: Series | null) =>
  Boolean(stored && movingShare(next) < movingShare(stored) / 2)

/** The values of a stream at other times than those it was recorded at. */
function resample(name: string, values: unknown[], recordedAt: number[], times: number[]) {
  const isHeld = HELD_STREAMS.has(name)
  const maxSec = maxSampleSec(
    recordedAt,
    name === 'heartrate' ? MAX_HEART_RATE_SAMPLE_SEC : MAX_SAMPLE_SEC
  )
  const gap = typeof values[0] === 'boolean' ? false : 0
  let index = -1
  return times.map((time) => {
    while (index + 1 < recordedAt.length && recordedAt[index + 1]! <= time) index++
    if (isHeld) return values[Math.max(index, 0)]
    return index >= 0 && time - recordedAt[index]! <= maxSec ? values[index] : gap
  })
}

/**
 * The streams of the new file, completed with the stored ones that it lacks. All of them share the
 * clock then. `storedOffsetSec` is where the stored clock starts on the one of the new file, and the
 * result's `startShiftSec` is how much earlier than the new file the common clock starts.
 */
export function mergeRefreshedStreams<T extends Series & { time: number[] }>(
  next: T,
  stored: Series,
  storedOffsetSec: number
): { streams: T; startShiftSec: number } {
  const unchanged = { streams: next, startShiftSec: 0 }
  if (!hasSamples(stored.time)) return unchanged
  const storedTimes = (stored.time as number[]).map((time) => time + storedOffsetSec)
  const keepsDistance = coversLessDistance(next, stored)
  const kept = SERIES.filter(
    (name) =>
      (!isRecorded(name, next[name]) || (keepsDistance && DISTANCE_STREAMS.has(name))) &&
      isRecorded(name, stored[name]) &&
      (stored[name] as unknown[]).length === storedTimes.length
  )
  if (kept.length === 0) return unchanged

  const times = [...new Set([...next.time, ...storedTimes].map(Math.round))].sort((a, b) => a - b)
  const startShiftSec = Math.max(0, -times[0]!)
  const merged: Series = { ...next, time: times.map((time) => time + startShiftSec) }
  for (const name of SERIES) {
    const isKept = kept.includes(name)
    // Stored again as null, so that a missing altitude stays missing
    const values = !isKept
      ? next[name]
      : name === 'altitude'
        ? measuredAltitude(stored[name])
        : stored[name]
    if (!hasSamples(values)) continue
    merged[name] = resample(name, values, isKept ? storedTimes : next.time, times)
  }
  return { streams: merged as T, startShiftSec }
}

/** The power readings belong to the recording that the power stream comes from. */
export function powerReadingsAfterRefresh(
  next: Series,
  stored: Series | null,
  nextMeta: { powerReadings?: unknown }
) {
  const isKept = !isRecorded('watts', next.watts) && isRecorded('watts', stored?.watts)
  return isKept
    ? ((stored!.extrasMeta as { powerReadings?: unknown } | null)?.powerReadings ?? null)
    : nextMeta.powerReadings
}

/**
 * The update of a workout whose recording is replaced as a whole: a value of either recording that
 * the new one does not state is emptied, instead of staying from the old one.
 */
export function clearReplacedSummary<T extends object>(
  update: T,
  nextStreams: Series,
  storedStreams: Series | null
): T {
  const cleared = { ...update } as Record<string, unknown>
  for (const [stream, fields] of Object.entries(SUMMARY_FIELDS)) {
    if (!hasSamples(nextStreams[stream]) && !hasSamples(storedStreams?.[stream])) continue
    for (const field of fields) cleared[field] ??= null
  }
  return cleared as T
}

/** The update of the stored workout, without the values that belong to a stream which stays. */
export function mergeRefreshedSummary<T extends object>(
  update: T,
  nextStreams: Series,
  storedStreams: Series | null
): T {
  const merged = { ...update } as Record<string, unknown>
  const keepsDistance = coversLessDistance(nextStreams, storedStreams)
  const total = Number(merged.distanceMeters)
  const measured = (nextStreams.distance as number[] | undefined)?.at(-1) ?? 0
  // A total that is not the end of the stream comes from the platform itself.
  const hasOwnTotal = keepsDistance && total > 0 && Math.abs(total - measured) > 1
  for (const [stream, fields] of Object.entries(SUMMARY_FIELDS)) {
    for (const field of fields) {
      const isStored = isRecorded(stream, storedStreams?.[stream])
      const isKept = keepsDistance && isStored && DISTANCE_STREAMS.has(stream)
      if (!isKept && isRecorded(stream, nextStreams[stream])) merged[field] ??= null
      else if (isStored || !merged[field]) {
        Reflect.deleteProperty(merged, field)
      }
    }
  }
  if (!merged.distanceMeters && !keepsDistance && isRecorded('distance', nextStreams.distance)) {
    merged.distanceMeters = nextStreams.distance.at(-1)
  }
  if (hasOwnTotal) merged.distanceMeters = total
  // Zero stands for a value that the file does not hold.
  for (const field of ['durationSec', 'calories', 'distanceMeters']) {
    if (!merged[field]) Reflect.deleteProperty(merged, field)
  }
  return merged as T
}
