import FitParser from 'fit-file-parser'
import { normalizeFitSport } from './activity-mapping'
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
  temp: number[]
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
  // First pass counts timestamped records without allocating a filtered copy if unnecessary,
  // or collects only timestamped records when mixed.
  let sampleCount = 0
  for (let i = 0; i < records.length; i++) {
    if (records[i]?.timestamp) sampleCount++
  }

  const samples =
    sampleCount === records.length ? records : records.filter((record: any) => record?.timestamp)
  const n = samples.length

  if (n === 0) {
    return {
      time: [],
      distance: [],
      velocity: [],
      heartrate: [],
      cadence: [],
      watts: [],
      altitude: [],
      latlng: [],
      grade: [],
      moving: [],
      leftRightBalance: [],
      targetPower: [],
      temp: []
    }
  }

  // Lazily allocated streams so absent sensors pay zero memory.
  let time: number[] | null = null
  let lastTime = 0
  let firstTimeIdx = -1

  let distance: number[] | null = null
  let lastDistance = 0
  let firstDistanceIdx = -1

  let altitude: number[] | null = null
  let lastAltitude = 0
  let firstAltitudeIdx = -1

  let latlng: [number, number][] | null = null
  let lastLatLng: [number, number] | null = null
  let firstLatLngIdx = -1

  let temp: number[] | null = null
  let lastTemp = 0
  let firstTempIdx = -1

  let velocity: number[] | null = null
  let heartrate: number[] | null = null
  let cadence: number[] | null = null
  let watts: number[] | null = null
  let grade: number[] | null = null
  let leftRightBalance: number[] | null = null
  let targetPower: number[] | null = null

  const allocZeroFilled = (): number[] => new Array<number>(n).fill(0)

  // Single pass over all timestamped records.
  for (let i = 0; i < n; i++) {
    const r = samples[i]

    // Carried streams: gaps repeat previous value; leading gaps take the first known value.
    const t = r.elapsed_time
    if (t != null) {
      if (!time) {
        time = new Array<number>(n)
        firstTimeIdx = i
      }
      lastTime = t
      time[i] = t
    } else if (time) {
      time[i] = lastTime
    }

    const d = r.distance
    if (d != null) {
      if (!distance) {
        distance = new Array<number>(n)
        firstDistanceIdx = i
      }
      lastDistance = d
      distance[i] = d
    } else if (distance) {
      distance[i] = lastDistance
    }

    const alt = r.enhanced_altitude ?? r.altitude
    if (alt != null) {
      if (!altitude) {
        altitude = new Array<number>(n)
        firstAltitudeIdx = i
      }
      lastAltitude = alt
      altitude[i] = alt
    } else if (altitude) {
      altitude[i] = lastAltitude
    }

    if (r.temperature != null) {
      if (!temp) {
        temp = new Array<number>(n)
        firstTempIdx = i
      }
      lastTemp = r.temperature
    }
    if (temp) temp[i] = lastTemp

    if (Number.isFinite(r.position_lat) && Number.isFinite(r.position_long)) {
      const pair: [number, number] = [r.position_lat, r.position_long]
      if (!latlng) {
        latlng = new Array<[number, number]>(n)
        firstLatLngIdx = i
      }
      lastLatLng = pair
      latlng[i] = pair
    } else if (latlng && lastLatLng) {
      latlng[i] = lastLatLng
    }

    // Zero-filled streams: gaps become 0, absent sensors remain [].
    const v = r.enhanced_speed ?? r.speed
    if (v != null) {
      if (!velocity) velocity = allocZeroFilled()
      velocity[i] = v
    }

    const hr = r.heart_rate
    if (hr != null) {
      if (!heartrate) heartrate = allocZeroFilled()
      heartrate[i] = hr
    }

    const cad = r.cadence
    if (cad != null) {
      if (!cadence) cadence = allocZeroFilled()
      cadence[i] = cad
    }

    const pwr = r.power
    if (pwr != null) {
      if (!watts) watts = allocZeroFilled()
      watts[i] = pwr
    }

    const grd = r.grade
    if (grd != null) {
      if (!grade) grade = allocZeroFilled()
      grade[i] = grd
    }

    const lrb = r.left_right_balance
    if (lrb != null) {
      if (!leftRightBalance) leftRightBalance = allocZeroFilled()
      leftRightBalance[i] = lrb
    }

    const tp = r.target_power
    if (tp != null) {
      if (!targetPower) targetPower = allocZeroFilled()
      targetPower[i] = tp
    }
  }

  // Backfill any leading gaps in carried streams with their first known value.
  if (time && firstTimeIdx > 0) {
    const first = time[firstTimeIdx]!
    for (let i = 0; i < firstTimeIdx; i++) time[i] = first
  }
  if (distance && firstDistanceIdx > 0) {
    const first = distance[firstDistanceIdx]!
    for (let i = 0; i < firstDistanceIdx; i++) distance[i] = first
  }
  if (altitude && firstAltitudeIdx > 0) {
    const first = altitude[firstAltitudeIdx]!
    for (let i = 0; i < firstAltitudeIdx; i++) altitude[i] = first
  }
  if (latlng && firstLatLngIdx > 0) {
    const first = latlng[firstLatLngIdx]!
    for (let i = 0; i < firstLatLngIdx; i++) latlng[i] = first
  }
  if (temp && firstTempIdx > 0) temp.fill(temp[firstTempIdx]!, 0, firstTempIdx)

  const streams: FitStreams = {
    time: time ?? [],
    distance: distance ?? [],
    velocity: velocity ?? [],
    heartrate: heartrate ?? [],
    cadence: cadence ?? [],
    watts: watts ?? [],
    altitude: altitude ?? [],
    latlng: latlng ?? [],
    grade: grade ?? [],
    moving: [],
    leftRightBalance: leftRightBalance ?? [],
    targetPower: targetPower ?? [],
    temp: temp ?? []
  }

  // Fill in missing streams if possible
  const numRecords = streams.time.length

  // Grade: If missing but we have altitude and distance, we can calculate it
  if (
    numRecords > 0 &&
    streams.grade.length === 0 &&
    streams.altitude.length === numRecords &&
    streams.distance.length === numRecords
  ) {
    const computedGrade = new Array<number>(numRecords)
    computedGrade[0] = 0
    for (let i = 1; i < numRecords; i++) {
      const distDiff = streams.distance[i]! - streams.distance[i - 1]!
      const altDiff = streams.altitude[i]! - streams.altitude[i - 1]!
      computedGrade[i] = distDiff > 0 ? (altDiff / distDiff) * 100 : 0
    }
    streams.grade = computedGrade
  }

  // Moving: If missing, calculate based on speed/velocity
  if (numRecords > 0 && streams.moving.length === 0 && streams.velocity.length === numRecords) {
    const moving = new Array<boolean>(numRecords)
    for (let i = 0; i < numRecords; i++) moving[i] = streams.velocity[i]! > MOVING_THRESHOLD
    streams.moving = moving
  } else if (
    numRecords > 0 &&
    streams.moving.length === 0 &&
    streams.cadence.length === numRecords
  ) {
    // Fallback to cadence if velocity is missing (e.g. indoor trainer)
    const moving = new Array<boolean>(numRecords)
    for (let i = 0; i < numRecords; i++) moving[i] = streams.cadence[i]! > 0
    streams.moving = moving
  } else if (numRecords > 0 && streams.moving.length === 0 && streams.watts.length === numRecords) {
    // Fallback to power
    const moving = new Array<boolean>(numRecords)
    for (let i = 0; i < numRecords; i++) moving[i] = streams.watts[i]! > 0
    streams.moving = moving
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
    (hasOpaqueFilename
      ? `${capitalize(session.sport).replaceAll('_', ' ') || 'Workout'} workout`
      : filenameTitle)

  return {
    userId,
    externalId,
    source: 'fit_file',
    date: session.start_time ? new Date(session.start_time) : new Date(),
    title: preferredTitle,
    description: `Imported from ${filename}`,
    type: normalizeFitSport(session.sport, session.sub_sport ?? session.subSport),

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
    avgTemp: session.avg_temperature ?? undefined, // °C

    // Advanced
    normalizedPower: Math.round(session.normalized_power || 0) || undefined,
    // 0 without power data
    // Some devices write a negative one
    tss: session.training_stress_score > 0 ? session.training_stress_score : undefined,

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
  let totalTemp = 0
  let tempCount = 0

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
    if (record.temperature != null) {
      totalTemp += record.temperature
      tempCount++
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
    avg_temperature: tempCount > 0 ? Math.round(totalTemp / tempCount) : undefined,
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
