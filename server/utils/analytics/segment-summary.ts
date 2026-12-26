import { prisma } from '../db'
import { percentCompleteAxis } from './percent-complete'
import { toCanonicalCadenceStream } from '../../../shared/cadence'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { calculateZoneSeconds } from '../training-metrics'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { averageByTime, sampleCoverageSeconds } from '../interval-detection'
import { calculateNormalizedPower } from '../power-metrics'
import { replaceImplausiblePower } from '../stream-plausibility'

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
  altitude?: number[]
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

function sliceValid(stream: number[] | undefined, startIdx: number, endIdx: number) {
  return Array.isArray(stream) ? stream.slice(startIdx, endIdx + 1).filter(isFiniteNumber) : []
}

/**
 * A sample covers the time since the one before it, like in the power curve, so the first sample of
 * a segment only marks where it starts. `window` holds the exact times of a segment that starts or
 * ends between two samples.
 */
export function calculateSegmentMetricsFromStreams(
  streams: SegmentMetricStreams,
  startIdx: number,
  endIdx: number,
  window?: { startTime: number; endTime: number }
): Omit<SegmentSummaryResult, 'zoneDistribution'> {
  const time = streams.time || []
  const distance = streams.distance || []
  const watts = replaceImplausiblePower(streams.watts || [])
  const heartrate = streams.heartrate || []
  const cadence = streams.cadence || []
  const altitude = streams.altitude || []

  const safeStartIdx = Math.max(0, Math.min(startIdx, Math.max(0, time.length - 1)))
  const safeEndIdx = Math.max(safeStartIdx, Math.min(endIdx, Math.max(0, time.length - 1)))

  const covered = sampleCoverageSeconds(time)
  const indices: number[] = []
  const seconds: number[] = []
  const cover = (index: number, weight: number) => {
    if (!(weight > 0)) return
    indices.push(index)
    seconds.push(weight)
  }
  if (window) {
    cover(safeStartIdx, Math.min(covered[safeStartIdx]!, time[safeStartIdx]! - window.startTime))
  } else if (safeStartIdx === 0) {
    // Before the first sample of the recording there is no other segment that could count it
    cover(0, covered[0] ?? 0)
  }
  for (let i = safeStartIdx + 1; i <= safeEndIdx; i++) cover(i, covered[i]!)
  const next = safeEndIdx + 1
  if (window && next < time.length) {
    cover(next, Math.min(covered[next]!, window.endTime - (time[next]! - covered[next]!)))
  }

  const segmentWatts = readingsOf(watts, indices)
  // Normalized power works on seconds
  const secondWatts: number[] = []
  let measuredSeconds = 0
  segmentWatts.forEach((value, i) => {
    if (!Number.isFinite(value)) return
    measuredSeconds += seconds[i]!
    // Counted from the start, so that samples of a part of a second do not each become one
    while (secondWatts.length < Math.round(measuredSeconds)) secondWatts.push(value)
  })
  // 0 means the sensor sent no reading
  const segmentHr = readingsOf(heartrate, indices, (hr) => hr > 0)
  const segmentCadence = readingsOf(cadence, indices)
  const segmentAltitude = sliceValid(altitude, safeStartIdx, safeEndIdx)

  const startTime = time[safeStartIdx] || 0
  const endTime = time[safeEndIdx] || startTime
  const durationSec = Math.max(0, endTime - startTime)

  const startDistance = distance[safeStartIdx]
  const endDistance = distance[safeEndIdx]
  const distanceMeters =
    isFiniteNumber(startDistance) && isFiniteNumber(endDistance)
      ? Math.max(0, endDistance - startDistance)
      : 0

  let elevationGain = 0
  if (segmentAltitude.length > 1) {
    for (let i = 1; i < segmentAltitude.length; i++) {
      const diff = segmentAltitude[i]! - segmentAltitude[i - 1]!
      if (diff > 0) elevationGain += diff
    }
  }

  const startAltitude = altitude[safeStartIdx]
  const endAltitude = altitude[safeEndIdx]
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
    averageWatts: averageByTime(segmentWatts, seconds),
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
  const altitude = s.altitude as number[]

  let alignmentStream: number[]
  if (range.alignment === 'percent_complete') {
    alignmentStream = percentCompleteAxis(time)
  } else {
    alignmentStream = range.alignment === 'elapsed_time' ? time : distance
  }

  if (!alignmentStream) throw new Error('Alignment stream not found')

  const indices = findRangeIndices(alignmentStream, range.start, range.end)
  const { startIdx, endIdx } = indices ?? { startIdx: 0, endIdx: 0 }

  if (startIdx >= endIdx) {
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
    { time, distance, watts, heartrate, cadence, altitude },
    startIdx,
    endIdx,
    range.alignment === 'elapsed_time' ? { startTime: range.start, endTime: range.end } : undefined
  )

  // Zone Distribution for Segment
  const sportSettings = await sportSettingsRepository.getForActivityType(
    userId,
    workout.type || 'Cycling'
  )
  const hrZones = (sportSettings?.hrZones as any[]) || []
  const powerZones = (sportSettings?.powerZones as any[]) || []

  const segmentTime = time?.slice(startIdx, endIdx + 1)
  const distribute = (
    type: 'hr' | 'power',
    stream: number[] | undefined,
    zones: any[],
    isReading?: (value: number) => boolean
  ) => {
    const values = stream?.slice(startIdx, endIdx + 1) || []
    if (zones.length === 0) return
    const seconds = calculateZoneSeconds(segmentTime, values, zones, isReading)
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
  distribute('hr', heartrate, hrZones, (hr) => hr > 0)
  distribute('power', watts, powerZones)

  return {
    ...metrics,
    zoneDistribution: zoneResult
  }
}
