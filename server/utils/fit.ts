import FitParser from 'fit-file-parser'
import { normalizeSnowSport } from './activity-mapping'
import { MAX_COASTING_SEC, sampleSeconds, type PowerReadings } from './power-metrics'
import {
  calculateLapSplits,
  calculatePaceVariability,
  calculateTimeInPaceZones,
  analyzePacingStrategy,
  detectSurges
} from './pacing'

/**
 * Parsed FIT file data structure
 */
export interface FitData {
  protocolVersion: number
  profileVersion: number
  activity: any
  sessions: any[]
  laps: any[]
  records: any[]
  events: any[]
  device_infos: any[]
  [key: string]: any
}

/**
 * Produce an ArrayBuffer for fit-file-parser without an unnecessary full copy.
 *
 * fit-file-parser only skips its internal copy when given an ArrayBuffer; for
 * Buffer/Uint8Array inputs it allocates a new ArrayBuffer and copies every byte.
 * Large FIT downloads typically own their underlying ArrayBuffer
 * (byteOffset === 0 and byteLength === buffer.byteLength), so we can pass that
 * through with zero extra allocation.
 *
 * Node's small-buffer pool (and other TypedArray views) may expose a larger
 * underlying ArrayBuffer with a non-zero byteOffset. In that case a slice copy
 * is required so the parser — which wraps the whole ArrayBuffer — does not read
 * adjacent unrelated bytes. That copy is intentionally kept as ArrayBuffer
 * (not Buffer) so fit-file-parser does not copy a second time.
 */
export function toFitParserArrayBuffer(buffer: Buffer): ArrayBuffer {
  const { buffer: arrayBuffer, byteOffset, byteLength } = buffer
  if (
    byteOffset === 0 &&
    byteLength === arrayBuffer.byteLength &&
    arrayBuffer instanceof ArrayBuffer
  ) {
    return arrayBuffer
  }
  return arrayBuffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer
}

/**
 * A crashed device or a partial download leaves a file shorter than its header
 * says, and the parser refuses it. Correcting the size on a copy lets it read the
 * records that are there.
 */
function correctTruncatedSize(data: ArrayBuffer): ArrayBuffer {
  if (data.byteLength < 12 || Buffer.from(data, 8, 4).toString('latin1') !== '.FIT') return data
  const view = new DataView(data)
  const available = data.byteLength - view.getUint8(0)
  if (available <= 0 || view.getUint32(4, true) <= available) return data

  const copy = data.slice(0)
  new DataView(copy).setUint32(4, available, true)
  return copy
}

/**
 * Parse a FIT file buffer into a structured object
 */
export function parseFitFile(buffer: Buffer): Promise<FitData> {
  return new Promise((resolve, reject) => {
    const fitParser = new FitParser({
      force: true,
      speedUnit: 'm/s', // Consistent with database units
      lengthUnit: 'm',
      temperatureUnit: 'celsius',
      elapsedRecordField: true,
      mode: 'list'
    })

    // Prefer the Buffer's underlying ArrayBuffer when it already owns the full
    // byte range (no slice). Only copy when the Buffer is a view into a larger
    // slab — see toFitParserArrayBuffer.
    const cleanBuffer = correctTruncatedSize(toFitParserArrayBuffer(buffer))

    fitParser.parse(cleanBuffer as any, (error: any, data: any) => {
      if (error) {
        reject(typeof error === 'string' ? new Error(error) : error)
      } else {
        // A second copy of every record, which we never read. It would keep the
        // memory in use after the caller has released the collections above.
        delete data.messages
        resolve(data)
      }
    })
  })
}

interface FitStreams {
  time: number[]
  distance: number[]
  velocity: number[]
  heartrate: number[]
  cadence: number[]
  watts: number[]
  altitude: number[]
  latlng: [number, number][]
  grade: number[]
  moving: boolean[]
  leftRightBalance: number[]
  targetPower: number[]
  [key: string]: any[]
}

function summarizeObjectKeys(items: any[], limit = 80): Array<{ key: string; count: number }> {
  const counts = new Map<string, number>()
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue
    for (const key of Object.keys(item)) {
      counts.set(key, (counts.get(key) || 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit)
}

/**
 * Extract non-stream FIT metadata for debugging/UI feature expansion.
 * This is intentionally compact and avoids storing full record payloads.
 */
/** What the streams can't tell about the power meter; null without one. */
function measurePowerReadings(records: any[]): PowerReadings | null {
  const samples = records.filter((record) => record.timestamp)
  if (!samples.some((record) => record.power != null)) return null

  const seconds = sampleSeconds(
    samples.map((record) => new Date(record.timestamp).getTime() / 1000)
  )
  const sum = (isCounted: (record: any) => boolean) =>
    samples.reduce((total, record, i) => (isCounted(record) ? total + seconds[i]! : total), 0)
  const isMoving = (record: any) => (recordSpeed(record) ?? 0) > MOVING_THRESHOLD
  // Without any movement, as on a trainer, a speed of zero does not mean that the athlete stopped.
  const hasMovement = samples.some(isMoving)
  const isStopped = (record: any) => hasMovement && recordSpeed(record) != null && !isMoving(record)

  let stoppedSec = 0
  let coastingSec = 0
  let silentSec = 0
  const endSilence = () => {
    if (silentSec < MAX_COASTING_SEC) coastingSec += silentSec
    silentSec = 0
  }
  samples.forEach((record, i) => {
    if (record.power != null) endSilence()
    else if (record.cadence) return
    else if (isStopped(record)) stoppedSec += seconds[i]!
    else silentSec += seconds[i]!
  })
  endSilence()
  return { readingSec: sum((record) => record.power != null), stoppedSec, coastingSec }
}

export function extractFitExtrasMeta(fitData: FitData) {
  const sessions = Array.isArray(fitData?.sessions) ? fitData.sessions : []
  const laps = Array.isArray(fitData?.laps) ? fitData.laps : []
  const events = Array.isArray(fitData?.events) ? fitData.events : []
  const records = Array.isArray(fitData?.records) ? fitData.records : []
  const deviceInfos = Array.isArray((fitData as any)?.device_infos)
    ? (fitData as any).device_infos
    : []

  const session = sessions[0] || null
  const lap0 = laps[0] || null
  const eventTypeCounts = new Map<string, number>()
  for (const event of events) {
    const key = String(event?.event || event?.event_type || 'unknown')
    eventTypeCounts.set(key, (eventTypeCounts.get(key) || 0) + 1)
  }

  return {
    parsedAt: new Date().toISOString(),
    powerReadings: measurePowerReadings(records),
    protocolVersion: fitData?.protocolVersion ?? null,
    profileVersion: fitData?.profileVersion ?? null,
    counts: {
      sessions: sessions.length,
      laps: laps.length,
      events: events.length,
      records: records.length,
      deviceInfos: deviceInfos.length
    },
    deviceInfos: deviceInfos.slice(0, 12).map((d: any) => ({
      manufacturer: d?.manufacturer ?? null,
      product: d?.product ?? null,
      productName: d?.product_name || d?.productName || null,
      serialNumber: d?.serial_number || d?.serialNumber || null,
      softwareVersion: d?.software_version || d?.softwareVersion || null,
      batteryStatus: d?.battery_status || d?.batteryStatus || null
    })),
    sessionSummary: session
      ? {
          sport: session?.sport ?? null,
          subSport: session?.sub_sport ?? session?.subSport ?? null,
          startTime: session?.start_time ?? null,
          totalElapsedTime: session?.total_elapsed_time ?? null,
          totalTimerTime: session?.total_timer_time ?? null,
          totalDistance: session?.total_distance ?? null,
          totalAscent: session?.total_ascent ?? null,
          totalDescent: session?.total_descent ?? null,
          totalCalories: session?.total_calories ?? null,
          avgSpeed: session?.enhanced_avg_speed ?? session?.avg_speed ?? null,
          maxSpeed: session?.enhanced_max_speed ?? session?.max_speed ?? null,
          avgHeartRate: session?.avg_heart_rate ?? null,
          maxHeartRate: session?.max_heart_rate ?? null,
          avgPower: session?.avg_power ?? null,
          maxPower: session?.max_power ?? null,
          normalizedPower: session?.normalized_power ?? null,
          trainingStressScore: session?.training_stress_score ?? null
        }
      : null,
    lapPreview: lap0
      ? {
          startTime: lap0?.start_time ?? null,
          totalElapsedTime: lap0?.total_elapsed_time ?? null,
          totalTimerTime: lap0?.total_timer_time ?? null,
          totalDistance: lap0?.total_distance ?? null,
          totalCalories: lap0?.total_calories ?? null,
          avgSpeed: lap0?.enhanced_avg_speed ?? lap0?.avg_speed ?? null,
          avgHeartRate: lap0?.avg_heart_rate ?? null,
          avgPower: lap0?.avg_power ?? null
        }
      : null,
    eventTypeCounts: [...eventTypeCounts.entries()]
      .map(([event, count]) => ({ event, count }))
      .sort((a, b) => b.count - a.count || a.event.localeCompare(b.event)),
    topRecordKeys: summarizeObjectKeys(records, 80)
  }
}

// fit-file-parser keys the wider FIT fields separately; same units as the legacy ones,
// and absent when the file holds no valid value.
const recordSpeed = (record: any) => record.enhanced_speed ?? record.speed
const MOVING_THRESHOLD = 0.5 // m/s
const recordAltitude = (record: any) => record.enhanced_altitude ?? record.altitude

/**
 * Extract time-series streams from FIT records.
 *
 * Every timestamped record adds one element to each stream, so an index means the same
 * moment in all of them. A field that is absent from the whole file stays an empty stream.
 */
export function extractFitStreams(records: any[]) {
  // Only include records with timestamps
  const samples = records.filter((record: any) => record.timestamp)

  // Gaps become 0, matching the workoutStreamRepository sanitizers.
  const zeroFilled = (read: (record: any) => number | undefined): number[] => {
    const values = samples.map(read)
    return values.some((value) => value != null) ? values.map((value) => value ?? 0) : []
  }

  // Gaps repeat the previous value; leading gaps take the first known one.
  const carried = <T>(read: (record: any) => T | undefined): T[] => {
    const values = samples.map(read)
    const first = values.find((value) => value != null)
    if (first == null) return []

    let last: T = first
    return values.map((value) => (last = value ?? last))
  }

  const streams: FitStreams = {
    time: carried((record) => record.elapsed_time),
    distance: carried((record) => record.distance),
    velocity: zeroFilled(recordSpeed), // pace/speed
    heartrate: zeroFilled((record) => record.heart_rate),
    cadence: zeroFilled((record) => record.cadence),
    watts: zeroFilled((record) => record.power),
    altitude: carried(recordAltitude),
    latlng: carried<[number, number]>((record) =>
      record.position_lat && record.position_long
        ? [record.position_lat, record.position_long]
        : undefined
    ),
    grade: zeroFilled((record) => record.grade),
    moving: [],
    leftRightBalance: zeroFilled((record) => record.left_right_balance),
    targetPower: zeroFilled((record) => record.target_power)
  }

  // Fill in missing streams if possible
  const numRecords = streams.time.length

  // Grade: If missing but we have altitude and distance, we can calculate it
  if (
    streams.grade.length === 0 &&
    streams.altitude.length === numRecords &&
    streams.distance.length === numRecords
  ) {
    // Simple grade calculation
    for (let i = 0; i < numRecords; i++) {
      if (i === 0) {
        streams.grade.push(0)
        continue
      }

      const currentDist = streams.distance[i]
      const prevDist = streams.distance[i - 1]
      const currentAlt = streams.altitude[i]
      const prevAlt = streams.altitude[i - 1]

      if (
        currentDist !== undefined &&
        prevDist !== undefined &&
        currentAlt !== undefined &&
        prevAlt !== undefined
      ) {
        const distDiff = currentDist - prevDist
        const altDiff = currentAlt - prevAlt

        if (distDiff > 0) {
          streams.grade.push((altDiff / distDiff) * 100)
        } else {
          streams.grade.push(0)
        }
      } else {
        streams.grade.push(0)
      }
    }
  }

  // Moving: If missing, calculate based on speed/velocity
  if (streams.moving.length === 0 && streams.velocity.length === numRecords) {
    streams.moving = streams.velocity.map((v) => v > MOVING_THRESHOLD)
  } else if (streams.moving.length === 0 && streams.cadence.length === numRecords) {
    // Fallback to cadence if velocity is missing (e.g. indoor trainer)
    streams.moving = streams.cadence.map((c) => c > 0)
  } else if (streams.moving.length === 0 && streams.watts.length === numRecords) {
    // Fallback to power
    streams.moving = streams.watts.map((p) => p > 0)
  }

  return streams
}

/**
 * Normalize a FIT session into a standard Workout structure
 */
export function normalizeFitSession(
  session: any,
  userId: string,
  filename: string,
  activityName?: string
) {
  // Generate a predictable external ID based on file info
  // Use timestamp if available, otherwise filename hash
  const timestamp = session.start_time ? new Date(session.start_time).getTime() : Date.now()
  const externalId = `fit_${timestamp}_${filename.replace(/\W/g, '_')}`
  const filenameTitle = filename
    .replace(/\.fit$/i, '')
    .replace(/[_-]/g, ' ')
    .trim()
  const hasOpaqueFilename = /^[\d\s]+$/.test(filenameTitle)
  const preferredTitle =
    activityName?.trim() ||
    (hasOpaqueFilename ? `${capitalize(session.sport) || 'Workout'} workout` : filenameTitle)

  return {
    userId,
    externalId,
    source: 'fit_file',
    date: session.start_time ? new Date(session.start_time) : new Date(),
    title: preferredTitle,
    description: `Imported from ${filename}`,
    type:
      normalizeSnowSport(`${session.sub_sport ?? session.subSport ?? ''}_${session.sport ?? ''}`) ??
      (session.sport ? capitalize(session.sport) : 'Activity'),

    // Core Metrics
    durationSec: Math.round(session.total_timer_time || 0),
    distanceMeters: session.total_distance,
    elevationGain: Math.round(session.total_ascent || 0),
    calories: Math.round(session.total_calories || 0),

    // Averages
    averageWatts: Math.round(session.avg_power || 0) || undefined,
    maxWatts: Math.round(session.max_power || 0) || undefined,
    averageHr: Math.round(session.avg_heart_rate || 0) || undefined,
    maxHr: Math.round(session.max_heart_rate || 0) || undefined,
    averageCadence: Math.round(session.avg_cadence || 0) || undefined,
    maxCadence: Math.round(session.max_cadence || 0) || undefined,
    averageSpeed: session.enhanced_avg_speed ?? session.avg_speed, // m/s

    // Advanced
    normalizedPower: Math.round(session.normalized_power || 0) || undefined,
    tss: session.training_stress_score,

    // Raw data
    rawJson: session
  }
}

function capitalize(s: string) {
  if (typeof s !== 'string') return ''
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
}

/**
 * Reconstruct a session object from records if the main session message is missing
 */
export function reconstructSessionFromRecords(records: any[]) {
  if (!records || records.length === 0) return null

  // Sort records by timestamp just in case
  const sortedRecords = [...records].sort((a, b) => {
    const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0
    const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0
    return tA - tB
  })

  const firstRecord = sortedRecords[0]
  const lastRecord = sortedRecords[sortedRecords.length - 1]

  // Initialize accumulators
  let totalPower = 0
  let totalHr = 0
  let totalCadence = 0
  let totalSpeed = 0
  let powerCount = 0
  let hrCount = 0
  let cadenceCount = 0
  let speedCount = 0

  let maxPower = 0
  let maxHr = 0
  let maxCadence = 0

  sortedRecords.forEach((record) => {
    if (record.power !== undefined) {
      totalPower += record.power
      powerCount++
      if (record.power > maxPower) maxPower = record.power
    }
    if (record.heart_rate !== undefined) {
      totalHr += record.heart_rate
      hrCount++
      if (record.heart_rate > maxHr) maxHr = record.heart_rate
    }
    if (record.cadence !== undefined) {
      totalCadence += record.cadence
      cadenceCount++
      if (record.cadence > maxCadence) maxCadence = record.cadence
    }
    const speed = recordSpeed(record)
    if (speed !== undefined) {
      totalSpeed += speed
      speedCount++
    }
  })

  const startTime = firstRecord.timestamp ? new Date(firstRecord.timestamp) : new Date()

  // Use the last record's timer (which leaves out pauses) if available, otherwise calc diff
  let totalTimerTime = lastRecord.timer_time || lastRecord.elapsed_time || 0
  if (!totalTimerTime && lastRecord.timestamp && firstRecord.timestamp) {
    totalTimerTime =
      (new Date(lastRecord.timestamp).getTime() - new Date(firstRecord.timestamp).getTime()) / 1000
  }

  const totalDistance = lastRecord.distance || 0

  return {
    start_time: startTime,
    total_timer_time: totalTimerTime,
    total_distance: totalDistance,
    total_ascent: 0, // Hard to calc without complex logic from altitude stream
    total_calories: 0,
    avg_power: powerCount > 0 ? Math.round(totalPower / powerCount) : 0,
    max_power: maxPower,
    avg_heart_rate: hrCount > 0 ? Math.round(totalHr / hrCount) : 0,
    max_heart_rate: maxHr,
    avg_cadence: cadenceCount > 0 ? Math.round(totalCadence / cadenceCount) : 0,
    max_cadence: maxCadence,
    avg_speed: speedCount > 0 ? totalSpeed / speedCount : 0,
    sport: 'Activity', // Generic default
    reconstructed: true
  }
}

const timeOf = (value: unknown) => new Date(value as string).getTime()

/**
 * One part per session that is an activity of its own, each holding only the messages of its
 * time range. Files with a single session are returned unchanged.
 */
export function splitFitSessions(fitData: FitData): { session: any; fitData: FitData }[] {
  const sessions = fitData.sessions || []
  const activities = sessions.filter((session) => session.sport !== 'transition')

  // Without start times the records cannot be assigned to a session.
  if (
    sessions.length < 2 ||
    activities.length === 0 ||
    sessions.some((session) => !session.start_time)
  ) {
    return sessions.slice(0, 1).map((session) => ({ session, fitData }))
  }

  return activities.map((session) => {
    const start = timeOf(session.start_time)
    const nextStart = Math.min(
      ...sessions.map((other) => timeOf(other.start_time)).filter((other) => other > start)
    )
    const elapsedSec = session.total_elapsed_time ?? session.total_timer_time
    // Record timestamps are whole seconds, so a fractional duration can end just before one.
    const end = elapsedSec ? start + Math.ceil(elapsedSec) * 1000 : Infinity
    const isInside = (value: unknown) => {
      const time = timeOf(value)
      return time >= start && time <= end && time < nextStart
    }

    return {
      session,
      fitData: {
        ...fitData,
        sessions: [session],
        laps: (fitData.laps || []).filter((lap) => isInside(lap.start_time)),
        events: (fitData.events || []).filter((event) => isInside(event.timestamp)),
        records: rebaseRecords(
          (fitData.records || []).filter((record) => isInside(record.timestamp)),
          (fitData.records || []).findLast(
            (record) => timeOf(record.timestamp) < start && record.distance != null
          )?.distance,
          session.total_distance
        )
      }
    }
  })
}

/**
 * Start the running totals of a session at zero. Some devices restart the distance for each
 * session and others count on: only shift it if that brings its end closer to the total.
 */
function rebaseRecords(records: any[], previousDistance = 0, totalDistance?: number) {
  const firstElapsed = records[0]?.elapsed_time ?? 0
  const distances = records.map((record) => record.distance).filter((value) => value != null)
  const lastDistance = distances.at(-1) ?? 0
  const countsOn =
    (distances[0] ?? 0) >= previousDistance &&
    (totalDistance == null ||
      Math.abs(lastDistance - previousDistance - totalDistance) <
        Math.abs(lastDistance - totalDistance))
  const distanceOffset = countsOn ? previousDistance : 0

  return records.map((record) => ({
    ...record,
    ...(record.elapsed_time != null && { elapsed_time: record.elapsed_time - firstElapsed }),
    ...(record.distance != null && { distance: record.distance - distanceOffset })
  }))
}
