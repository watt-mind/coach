import FitParser from 'fit-file-parser'
import { normalizeFitSport } from './activity-mapping'
import { findPauses, fitTime, toActiveTimes, withSessionStarts } from './fit-clock'
import {
  coversWorkoutWithPower,
  isFixedSlowRate,
  isSlowRecording,
  MAX_COASTING_SEC,
  normalizeWattsStream,
  sampleSeconds,
  summarizePowerFromWatts,
  type PowerReadings
} from './power-metrics'
import { isPlausibleHeartRate } from './stream-plausibility'
import { averageOverTime } from './time-weighting'
import { measuredPower, type PowerGap } from '../../shared/power-gaps'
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
        dropRecordsBeforeClock(data)
        const fitData = withSessionStarts(data as FitData)
        adoptDeveloperPower(fitData)
        resolve(fitData)
      }
    })
  })
}

/**
 * The first records can come from before the clock of the device was set. The parser counts from
 * them, so the clock of the records starts again at the first one with a real time.
 */
function dropRecordsBeforeClock(fitData: FitData) {
  const records = fitData.records ?? []
  const first = records.findIndex((record) => fitTime(record.timestamp) !== null)
  if (first <= 0) return
  fitData.records = restartClock(
    records.slice(first).filter((record) => fitTime(record.timestamp) !== null)
  )
}

/** The running times of the records, counted from the first one. */
function restartClock(records: any[]): any[] {
  const { elapsed_time: firstElapsed = 0, timer_time: firstTimer = 0 } = records[0] ?? {}
  return records.map((record) => ({
    ...record,
    ...(record.elapsed_time != null && { elapsed_time: record.elapsed_time - firstElapsed }),
    ...(record.timer_time != null && { timer_time: record.timer_time - firstTimer })
  }))
}

const POWER_FIELD_NUMBER = 7

/**
 * Foot pods write running power into a field of their own, which says that it stands for the native
 * power of a record. Only a file without native power takes it, or a session of a multisport file.
 */
function adoptDeveloperPower(fitData: FitData) {
  const records = fitData.records ?? []
  const sessions = fitData.sessions ?? []
  if (!records.some((record) => record.power != null)) {
    if (adoptPowerField(fitData, records)) fitData.hasDeveloperPower = true
    return
  }
  if (sessions.length < 2 || sessions.some((session) => !session.start_time)) return
  fitData.developerPowerSessions = sessions.filter((session) => {
    const isInside = sessionRange(session, sessions)
    const own = records.filter((record) => isInside(record.timestamp))
    return !own.some((record) => record.power != null) && adoptPowerField(fitData, own)
  })
}

/** False when no field of the file holds power for these records. */
function adoptPowerField(fitData: FitData, records: any[]): boolean {
  const isReading = (value: unknown) => typeof value === 'number' && value >= 0 && value < 65535
  const field = (fitData.field_descriptions ?? []).find(
    (description: any) =>
      ['record', 20].includes(description.native_mesg_num) &&
      description.native_field_num === POWER_FIELD_NUMBER &&
      /^w(att(s)?)?$/i.test(String(description.units).trim()) &&
      records.some((record) => isReading(record[description.field_name]))
  )
  if (!field) return false
  for (const record of records) {
    const value = record[field.field_name]
    if (isReading(value)) record.power = Math.round(value)
  }
  return true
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
  const firstTime = new Date(samples[0].timestamp).getTime()
  const timeOfSample = (i: number): number =>
    samples[i].elapsed_time ?? (new Date(samples[i].timestamp).getTime() - firstTime) / 1000
  const gaps: PowerGap[] = []
  let gapStart = -1
  let gapSec = 0
  const endGap = (next: number) => {
    if (gapSec >= MAX_COASTING_SEC) gaps.push([timeOfSample(gapStart), timeOfSample(next - 1)])
    gapStart = -1
    gapSec = 0
  }
  const endSilence = () => {
    if (silentSec < MAX_COASTING_SEC) coastingSec += silentSec
    silentSec = 0
  }
  samples.forEach((record, i) => {
    if (record.power != null) endGap(i)
    else {
      if (gapStart < 0) gapStart = i
      gapSec += seconds[i]!
    }

    if (record.power != null) endSilence()
    else if (record.cadence) return
    else if (isStopped(record)) stoppedSec += seconds[i]!
    else silentSec += seconds[i]!
  })
  endSilence()
  endGap(samples.length)
  return {
    readingSec: sum((record) => record.power != null),
    stoppedSec,
    coastingSec,
    ...(gaps.length > 0 && { gaps })
  }
}

/**
 * Extract non-stream FIT metadata for debugging/UI feature expansion.
 * This is intentionally compact and avoids storing full record payloads.
 */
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
 * The share of the right leg in percent, as Intervals.icu sends it. A value that is not marked as
 * the right leg's can be either's, so it says nothing.
 */
function rightLegShare(balance: any): number | null {
  const share = typeof balance === 'object' ? (balance?.right ? balance.value : null) : balance
  return share >= 0 && share <= 100 ? share : null
}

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

    const lrb = r.left_right_balance == null ? null : rightLegShare(r.left_right_balance)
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

  // Moving: If missing, calculate based on speed/velocity. A trainer can send a speed of zero
  // throughout, which says nothing while the athlete pedals.
  const hasPositive = (values: number[]) => values.some((value) => value > 0)
  const hasUsableSpeed =
    hasPositive(streams.velocity) || !(hasPositive(streams.cadence) || hasPositive(streams.watts))
  if (
    numRecords > 0 &&
    streams.moving.length === 0 &&
    streams.velocity.length === numRecords &&
    hasUsableSpeed
  ) {
    const moving = new Array<boolean>(numRecords)
    for (let i = 0; i < numRecords; i++) moving[i] = streams.velocity[i]! > MOVING_THRESHOLD
    streams.moving = moving
  } else if (
    numRecords > 0 &&
    streams.moving.length === 0 &&
    streams.cadence.length === numRecords &&
    (hasPositive(streams.cadence) || !hasPositive(streams.watts))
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

const INDOOR_SUB_SPORTS = new Set([
  'treadmill',
  'spin',
  'indoor_cycling',
  'indoor_hand_cycling',
  'indoor_rowing',
  'indoor_running',
  'indoor_skiing',
  'indoor_walking',
  'virtual_activity'
])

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
    elapsedTimeSec: Math.round(session.total_elapsed_time || 0) || undefined,
    distanceMeters: session.total_distance,
    elevationGain: Math.round(session.total_ascent || 0),
    calories: Math.round(session.total_calories || 0),
    kilojoules: Math.round((session.total_work || 0) / 1000) || undefined,
    trainer: INDOOR_SUB_SPORTS.has(session.sub_sport ?? session.subSport) || undefined,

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
 * Reconstruct a session object from records if the main session message is missing. Null when no
 * record has a time.
 */
export function reconstructSessionFromRecords(records: any[], events: any[] = []) {
  // Sort records by timestamp just in case
  const samples = (records || [])
    .filter((record) => fitTime(record?.timestamp) !== null)
    .sort((a, b) => fitTime(a.timestamp)! - fitTime(b.timestamp)!)
  if (samples.length === 0) return null

  const start = fitTime(samples[0].timestamp)!
  const lastRecord = samples.at(-1)
  const times = samples.map((record) => (fitTime(record.timestamp)! - start) / 1000)
  const summarize = (
    read: (record: any) => number | null | undefined,
    isReading: (value: number) => boolean = () => true
  ) => {
    const values = samples.map((record) => {
      const value = read(record)
      return value != null && isReading(value) ? value : null
    })
    return {
      average: averageOverTime(values, times) ?? 0,
      max: values.reduce<number>((max, value) => Math.max(max, value ?? 0), 0)
    }
  }
  const power = summarize((record) => record.power)
  const heartRate = summarize((record) => record.heart_rate, isPlausibleHeartRate)
  const cadence = summarize((record) => record.cadence)
  const temperature = averageOverTime(
    samples.map((record) => record.temperature ?? null),
    times
  )

  // The timer leaves out pauses
  const pauses = findPauses({ records: samples, events })
  const totalTimerTime = pauses.length
    ? toActiveTimes([times.at(-1)!], pauses)[0]!
    : lastRecord.timer_time || lastRecord.elapsed_time || times.at(-1)!

  return {
    start_time: new Date(start),
    total_timer_time: totalTimerTime,
    total_distance: samples.findLast((record) => record.distance != null)?.distance || 0,
    total_ascent: 0, // Hard to calc without complex logic from altitude stream
    total_calories: 0,
    avg_power: Math.round(power.average),
    max_power: power.max,
    avg_heart_rate: Math.round(heartRate.average),
    max_heart_rate: heartRate.max,
    avg_cadence: Math.round(cadence.average),
    max_cadence: cadence.max,
    avg_speed: summarize(recordSpeed).average,
    avg_temperature: temperature === null ? undefined : Math.round(temperature),
    sport: 'Activity', // Generic default
    reconstructed: true
  }
}

/** A pool swim can be recorded as lengths only. The pool length is in meters, whatever its unit. */
function poolDistance(session: any, lengths: any[] = []): number {
  const swum = lengths.filter((length) => length.length_type === 'active').length
  return (swum || session.num_active_lengths || 0) * (session.pool_length || 0)
}

/** The active time of a session in seconds, worked out when the file does not state it. */
export function fitSessionDuration(
  session: any,
  fitData: FitData,
  measured = reconstructSessionFromRecords(fitData.records, fitData.events)
): number | undefined {
  if (session.total_timer_time) return session.total_timer_time
  const pausedSec = findPauses({ ...fitData, sessions: [session] }).reduce(
    (sum, { from, to }) => sum + to - from,
    0
  )
  return Math.max(0, (session.total_elapsed_time || 0) - pausedSec) || measured?.total_timer_time
}

/**
 * The session with the values that it does not state worked out from its records, one by one.
 * Calories and ascent stay open. Power is only filled in where the meter covers the workout.
 */
export function completeFitSession(
  session: any,
  fitData: FitData,
  streams: ReturnType<typeof extractFitStreams>,
  powerReadings: PowerReadings | null
) {
  const measured = reconstructSessionFromRecords(fitData.records, fitData.events)
  const completed = {
    ...session,
    total_timer_time: fitSessionDuration(session, fitData, measured),
    total_distance:
      session.total_distance ??
      (measured?.total_distance || poolDistance(session, fitData.lengths) || undefined),
    avg_heart_rate: session.avg_heart_rate || measured?.avg_heart_rate,
    max_heart_rate: session.max_heart_rate || measured?.max_heart_rate,
    avg_cadence: session.avg_cadence || measured?.avg_cadence,
    max_cadence: session.max_cadence || measured?.max_cadence,
    avg_speed: session.avg_speed ?? (measured?.avg_speed || undefined)
  }

  const recording = { ...streams, extrasMeta: { powerReadings } }
  if (!coversWorkoutWithPower(recording, completed.total_timer_time)) return completed
  const watts = measuredPower(recording)
  // Between samples a minute apart a pause does not stand out, but the timer tells it.
  const times = isSlowRecording(streams.time)
    ? toActiveTimes(streams.time, findPauses(fitData, completed.total_timer_time))
    : streams.time
  const power = summarizePowerFromWatts(watts, times)
  const seconds = normalizeWattsStream(watts, times)
  // The first of samples far apart stands for an interval before the recording, which is no work
  const share =
    isFixedSlowRate(streams.time) && completed.total_timer_time
      ? Math.min(1, completed.total_timer_time / seconds.length)
      : 1
  const joules = Math.round(seconds.reduce((sum, value) => sum + value, 0) * share)
  return {
    ...completed,
    avg_power: session.avg_power || power?.averageWatts,
    max_power: session.max_power || power?.maxWatts,
    normalized_power: session.normalized_power || power?.normalizedPower,
    total_work: session.total_work || joules
  }
}

const timeOf = (value: unknown) => new Date(value as string).getTime()

/** Tells whether a time belongs to this session of a file whose sessions all have a start. */
function sessionRange(session: any, sessions: any[]): (value: unknown) => boolean {
  const start = timeOf(session.start_time)
  const nextStart = Math.min(
    ...sessions.map((other) => timeOf(other.start_time)).filter((other) => other > start)
  )
  // Record timestamps are whole seconds, so a fractional duration can end just before one. The
  // timer leaves out pauses, so it does not tell the end.
  const statedEnd = fitTime(session.timestamp) ?? 0
  const end = session.total_elapsed_time
    ? start + Math.ceil(session.total_elapsed_time) * 1000
    : statedEnd > start && statedEnd >= start + (session.total_timer_time ?? 0) * 1000
      ? statedEnd
      : Infinity
  return (value) => {
    const time = timeOf(value)
    return time >= start && time <= end && time < nextStart
  }
}

/**
 * One part per session that is an activity of its own, each holding only the messages of its
 * time range. Files with a single session are returned unchanged. None when a file has several and
 * nothing tells where one of them starts.
 */
export function splitFitSessions(file: FitData): { session: any; fitData: FitData }[] {
  const fitData = withSessionStarts(file)
  const sessions = fitData.sessions || []
  const activities = sessions.filter((session) => session.sport !== 'transition')

  if (sessions.length < 2 || activities.length === 0) {
    return sessions.slice(0, 1).map((session) => ({ session, fitData }))
  }
  // Without start times the records cannot be assigned to a session.
  if (sessions.some((session) => !session.start_time)) return []

  return activities.map((session) => {
    const start = timeOf(session.start_time)
    const isInside = sessionRange(session, sessions)

    return {
      session,
      fitData: {
        ...fitData,
        sessions: [session],
        hasDeveloperPower:
          fitData.hasDeveloperPower || Boolean(fitData.developerPowerSessions?.includes(session)),
        lengths: (fitData.lengths || []).filter((length: any) => isInside(length.start_time)),
        laps: (fitData.laps || []).filter((lap) => isInside(lap.start_time)),
        events: (fitData.events || []).filter((event) => isInside(event.timestamp)),
        records: rebaseRecords(
          (fitData.records || []).filter((record) => isInside(record.timestamp)),
          (fitData.records || []).findLast(
            (record) => timeOf(record.timestamp) < start && record.distance != null
          )?.distance,
          sessions
            .filter((other) => timeOf(other.start_time) < start)
            .reduce((sum, other) => sum + (other.total_distance ?? 0), 0),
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
function rebaseRecords(
  records: any[],
  previousDistance = 0,
  previousTotal = 0,
  totalDistance?: number
) {
  const distances = records.map((record) => record.distance).filter((value) => value != null)
  const lastDistance = distances.at(-1) ?? 0
  // The last sample can come before the end of the previous session, so its total counts, as far as
  // the samples on both sides allow.
  const offset = Math.min(Math.max(previousDistance, previousTotal), distances[0] ?? 0)
  const countsOn =
    offset >= previousDistance &&
    (totalDistance == null
      ? previousDistance > 0
      : Math.abs(lastDistance - offset - totalDistance) < Math.abs(lastDistance - totalDistance))
  const distanceOffset = countsOn ? offset : 0

  return restartClock(records).map((record) =>
    record.distance == null ? record : { ...record, distance: record.distance - distanceOffset }
  )
}
