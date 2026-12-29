import { prisma } from '../db'
import { percentCompleteAxis } from './percent-complete'
import { toCanonicalCadenceStream } from '../../../shared/cadence'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { getZoneIndex, resolveWorkoutZones } from '../training-metrics'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { averageByTime, sampleClock, sampleCoverageSeconds } from '../interval-detection'
import { calculateNormalizedPower } from '../power-metrics'
import {
  isPlausibleHeartRate,
  powerForBestEfforts,
  replaceImplausiblePower
} from '../stream-plausibility'
import { measuredPower } from '../../../shared/power-gaps'
import { measuredAltitude } from '../../../shared/altitude-gaps'

interface SegmentRange {
  start: number
  end: number
  alignment: 'elapsed_time' | 'distance' | 'percent_complete'
}

export interface SegmentSummaryResult {
  averageWatts: number | null
  maxWatts: number | null
  normalizedPower: number | null
  averageHr: number | null
  maxHr: number | null
  averageCadence: number | null
  /** m/s, like the stored average speed of a workout */
  averageSpeed: number | null
  durationSec: number
  distanceMeters: number
  elevationGain: number
  gradientPercent: number | null
  vam: number | null
  startIndex?: number
  endIndex?: number
  startTime?: number
  endTime?: number
  zoneDistribution?: {
    hr?: any
    power?: any
  }
}

interface SegmentMetricStreams {
  time?: number[]
  distance?: number[]
  watts?: number[]
  heartrate?: number[]
  cadence?: number[]
  /** Tells where the power meter was off, see `measuredPower` */
  extrasMeta?: unknown
  /** null where nothing was measured, see `measuredAltitude` */
  altitude?: (number | null)[]
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** NaN where a sample has no reading, so that it takes no part in an average. */
function readingsOf(
  stream: number[],
  indices: number[],
  isReading: (value: number) => boolean = () => true
) {
  return indices.map((i) => (isFiniteNumber(stream[i]) && isReading(stream[i]!) ? stream[i]! : NaN))
}

function max(values: number[]) {
  const highest = values.reduce((top, value) => (value > top ? value : top), -Infinity)
  return Number.isFinite(highest) ? highest : null
}

interface TimeWindow {
  startTime: number
  endTime: number
}

/**
 * The samples of a segment and the seconds that each of them stands for in it. A sample covers the
 * time since the one before it, like in the power curve, so the first sample of a segment only marks
 * where it starts.
 */
function segmentCoverage(time: number[], startIdx: number, endIdx: number, window?: TimeWindow) {
  const indices: number[] = []
  const seconds: number[] = []
  sampleCoverageSeconds(time).forEach((full, i) => {
    let weight = i > startIdx && i <= endIdx ? full : 0
    if (window) {
      weight = Math.min(time[i]!, window.endTime) - Math.max(time[i]! - full, window.startTime)
    }
    if (!(weight > 0)) return
    indices.push(i)
    seconds.push(weight)
  })
  return { indices, seconds }
}

/**
 * The power of a segment as the power curve measures it: a pause inside the window is 0 W for as
 * long as it lasts.
 */
function powerWithPauses(
  time: number[],
  watts: number[],
  coverage: ReturnType<typeof segmentCoverage>,
  window: TimeWindow
) {
  const { seconds: full, pauses } = sampleClock(time)
  const values: number[] = []
  const seconds: number[] = []
  const covered = new Map(coverage.indices.map((index, i) => [index, coverage.seconds[i]!]))
  time.forEach((at, i) => {
    const pauseEnd = at - full[i]!
    const paused =
      Math.min(pauseEnd, window.endTime) - Math.max(pauseEnd - pauses[i]!, window.startTime)
    if (pauses[i]! > 0 && paused > 0) {
      values.push(0)
      seconds.push(paused)
    }
    if (covered.has(i)) {
      values.push(isFiniteNumber(watts[i]) ? watts[i]! : NaN)
      seconds.push(covered.get(i)!)
    }
  })
  return { values, seconds }
}

/** The reading at a time between two samples, or that of `nearest` when one of them has none. */
function readingAt(stream: number[], time: number[], at: number, nearest: number) {
  const before = time.findLastIndex((value) => value <= at)
  const [t0, t1, v0, v1] = [time[before], time[before + 1], stream[before], stream[before + 1]]
  if (t0 === at) return v0
  if (![t0, t1, v0, v1].every(isFiniteNumber)) return stream[nearest]
  return v0! + ((v1! - v0!) * (at - t0!)) / (t1! - t0!)
}

/** The first sample stands for the time before it, as in the power curve. */
function recordingStart(time: number[]) {
  return (time[0] ?? 0) - (sampleCoverageSeconds(time)[0] ?? 0)
}

/**
 * The first and last sample of a time window, which can be the same one or lie just outside it.
 * Null when the window and the recording share no time.
 */
export function findWindowIndices(time: number[], window: TimeWindow) {
  const start = Math.max(window.startTime, recordingStart(time))
  const end = Math.min(window.endTime, time.at(-1) ?? start)
  if (!(end > start)) return null

  const first = time.findIndex((value) => value >= start)
  const last = Math.max(
    0,
    time.findLastIndex((value) => value <= end)
  )
  return { startIdx: Math.min(first, last), endIdx: Math.max(first, last) }
}

/**
 * `window` holds the exact times of a segment that starts or ends between two samples. With
 * `pausesAsZero` the power of a window counts its pauses, as a best effort does.
 */
export function calculateSegmentMetricsFromStreams(
  streams: SegmentMetricStreams,
  startIdx: number,
  endIdx: number,
  window?: TimeWindow,
  { pausesAsZero = false } = {}
): Omit<SegmentSummaryResult, 'zoneDistribution'> {
  const time = streams.time || []
  const distance = streams.distance || []
  // A best effort is measured on the stored stream, like the power curve. Everything else leaves
  // out the time when the meter was off.
  const watts = pausesAsZero
    ? powerForBestEfforts(streams.watts || [])
    : (measuredPower({
        watts: replaceImplausiblePower(streams.watts || []),
        time,
        extrasMeta: streams.extrasMeta
      }) as number[])
  const heartrate = streams.heartrate || []
  const cadence = streams.cadence || []
  const altitude = (streams.altitude || []).map((value) => value ?? NaN)

  const safeStartIdx = Math.max(0, Math.min(startIdx, Math.max(0, time.length - 1)))
  const safeEndIdx = Math.max(safeStartIdx, Math.min(endIdx, Math.max(0, time.length - 1)))

  const { indices, seconds } = segmentCoverage(time, safeStartIdx, safeEndIdx, window)

  const segmentWatts = readingsOf(watts, indices)
  const power =
    pausesAsZero && window && watts.length > 0
      ? powerWithPauses(time, watts, { indices, seconds }, window)
      : { values: segmentWatts, seconds }
  // Normalized power works on seconds
  const secondWatts: number[] = []
  let measuredSeconds = 0
  power.values.forEach((value, i) => {
    if (!Number.isFinite(value)) return
    measuredSeconds += power.seconds[i]!
    // Counted from the start, so that samples of a part of a second do not each become one
    while (secondWatts.length < Math.round(measuredSeconds)) secondWatts.push(value)
  })
  // 0 means the sensor sent no reading
  const segmentHr = readingsOf(heartrate, indices, isPlausibleHeartRate)
  const segmentCadence = readingsOf(cadence, indices)

  const startTime = window
    ? Math.max(window.startTime, recordingStart(time))
    : (time[safeStartIdx] ?? 0)
  const endTime = window
    ? Math.min(window.endTime, time.at(-1) ?? startTime)
    : (time[safeEndIdx] ?? startTime)
  const durationSec = Math.max(0, endTime - startTime)

  const atStart = (stream: number[]) =>
    window ? readingAt(stream, time, startTime, safeStartIdx) : stream[safeStartIdx]
  const atEnd = (stream: number[]) =>
    window ? readingAt(stream, time, endTime, safeEndIdx) : stream[safeEndIdx]

  const startDistance = atStart(distance)
  const endDistance = atEnd(distance)
  const distanceMeters =
    isFiniteNumber(startDistance) && isFiniteNumber(endDistance)
      ? Math.max(0, endDistance - startDistance)
      : 0

  const startAltitude = atStart(altitude)
  const endAltitude = atEnd(altitude)
  const segmentAltitude = [
    startAltitude,
    ...altitude.filter((_, i) =>
      window ? time[i]! > startTime && time[i]! < endTime : i > safeStartIdx && i < safeEndIdx
    ),
    endAltitude
  ].filter(isFiniteNumber)
  let elevationGain = 0
  if (segmentAltitude.length > 1) {
    for (let i = 1; i < segmentAltitude.length; i++) {
      const diff = segmentAltitude[i]! - segmentAltitude[i - 1]!
      if (diff > 0) elevationGain += diff
    }
  }

  const netElevation =
    isFiniteNumber(startAltitude) && isFiniteNumber(endAltitude)
      ? endAltitude - startAltitude
      : null
  const gradientPercent =
    netElevation !== null && distanceMeters > 0
      ? Math.round((netElevation / distanceMeters) * 1000) / 10
      : null
  const vam =
    durationSec > 0 && elevationGain > 0 ? Math.round((elevationGain / durationSec) * 3600) : null

  return {
    averageWatts: averageByTime(power.values, power.seconds),
    maxWatts: max(segmentWatts),
    normalizedPower:
      secondWatts.length > 0 ? Math.round(calculateNormalizedPower(secondWatts)) : null,
    averageHr: averageByTime(segmentHr, seconds),
    maxHr: max(segmentHr),
    averageCadence: averageByTime(segmentCadence, seconds),
    averageSpeed: durationSec > 0 && distanceMeters > 0 ? distanceMeters / durationSec : null,
    durationSec,
    distanceMeters,
    elevationGain: Math.round(elevationGain),
    gradientPercent,
    vam,
    startIndex: safeStartIdx,
    endIndex: safeEndIdx,
    startTime,
    endTime
  }
}

/** First and last sample inside the range, or null when no sample is. */
export function findRangeIndices(alignmentStream: number[], start: number, end: number) {
  const startIdx = alignmentStream.findIndex((value) => value >= start)
  let endIdx = alignmentStream.length - 1
  while (endIdx >= 0 && !(alignmentStream[endIdx]! <= end)) endIdx--
  return startIdx === -1 || endIdx < startIdx ? null : { startIdx, endIdx }
}

/**
 * Calculates metrics for a specific segment of a workout.
 */
export async function calculateSegmentSummary(
  userId: string,
  workoutId: string,
  range: SegmentRange
): Promise<SegmentSummaryResult> {
  const workout = await prisma.workout.findUnique({
    where: { id: workoutId },
    select: { type: true }
  })

  if (!workout) {
    throw new Error('Workout not found')
  }

  const streams = await workoutStreamRepository.findByWorkoutId(workoutId)
  if (!streams) {
    throw new Error('Workout or streams not found')
  }

  const s = streams as any
  const time = s.time as number[]
  const distance = s.distance as number[]
  const watts = s.watts as number[]
  const heartrate = s.heartrate as number[]
  // Converted as a whole stream: the average of a walked segment looks like a one-leg cadence
  const cadence = toCanonicalCadenceStream(s.cadence as number[], workout.type)
  const altitude = measuredAltitude(s.altitude)

  let alignmentStream: number[]
  if (range.alignment === 'percent_complete') {
    alignmentStream = percentCompleteAxis(time)
  } else {
    alignmentStream = range.alignment === 'elapsed_time' ? time : distance
  }

  if (!alignmentStream) throw new Error('Alignment stream not found')

  // A share of the elapsed time is a time as well
  let window: TimeWindow | undefined
  if (range.alignment === 'elapsed_time') {
    window = { startTime: range.start, endTime: range.end }
  } else if (range.alignment === 'percent_complete' && Number(time.at(-1)) > 0) {
    const total = time.at(-1)!
    window = { startTime: (range.start / 100) * total, endTime: (range.end / 100) * total }
  }

  // A time window can be measured between two samples, the other ranges need two of their own.
  const indices = window
    ? findWindowIndices(time, window)
    : findRangeIndices(alignmentStream, range.start, range.end)
  const { startIdx, endIdx } = indices ?? { startIdx: 0, endIdx: 0 }

  if (!indices || (!window && startIdx >= endIdx)) {
    // Fallback or empty result
    return {
      averageWatts: null,
      maxWatts: null,
      normalizedPower: null,
      averageHr: null,
      maxHr: null,
      averageCadence: null,
      averageSpeed: null,
      durationSec: 0,
      distanceMeters: 0,
      elevationGain: 0,
      gradientPercent: null,
      vam: null
    }
  }

  const metrics = calculateSegmentMetricsFromStreams(
    { time, distance, watts, heartrate, cadence, altitude, extrasMeta: s.extrasMeta },
    startIdx,
    endIdx,
    window
  )

  // Zone Distribution for Segment
  const [sportSettings, defaultProfile, user] = await Promise.all([
    sportSettingsRepository.getForActivityType(userId, workout.type || 'Cycling'),
    sportSettingsRepository.getDefault(userId),
    prisma.user.findUnique({
      where: { id: userId },
      select: { hrZones: true, powerZones: true, ftp: true, lthr: true, maxHr: true }
    })
  ])
  const { hr: hrZones, power: powerZones } = resolveWorkoutZones(
    sportSettings || defaultProfile,
    user,
    defaultProfile,
    workout.type
  )

  const coverage = segmentCoverage(time || [], startIdx, endIdx, window)
  const distribute = (
    type: 'hr' | 'power',
    stream: (number | null)[] | undefined,
    zones: any[],
    isReading: (value: number) => boolean = () => true
  ) => {
    if (zones.length === 0 || !stream) return
    const seconds = new Array<number>(zones.length).fill(0)
    const count = (index: number, weight: number) => {
      const value = stream[index]
      if (!isFiniteNumber(value) || !isReading(value)) return
      const zoneIndex = getZoneIndex(value, zones)
      if (zoneIndex >= 0) seconds[zoneIndex]! += weight
    }
    if (time?.length) {
      coverage.indices.forEach((index, i) => count(index, coverage.seconds[i]!))
    } else {
      // Without a clock each sample stands for a second.
      for (let i = startIdx; i <= endIdx; i++) count(i, 1)
    }
    const totalTime = seconds.reduce((sum, value) => sum + value, 0)
    if (totalTime <= 0) return
    zoneResult[type] = {
      type,
      totalTime,
      zones: zones.map((zone, i) => ({
        name: zone.name,
        timeSeconds: seconds[i],
        percentage: (seconds[i]! / totalTime) * 100
      }))
    }
  }

  const zoneResult: any = {}
  distribute('hr', heartrate, hrZones, isPlausibleHeartRate)
  // Like the zones of the whole workout, without the time when the power meter was off
  distribute('power', measuredPower(s), powerZones)

  return {
    ...metrics,
    zoneDistribution: zoneResult
  }
}
