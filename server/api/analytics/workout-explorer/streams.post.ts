import { z } from 'zod/v3'
import type { ChartColor } from '#shared/colors/chart-color'
import { requireAuth } from '../../../utils/auth-guard'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import { getAccessibleWorkout } from '../../../utils/analyticsScope'
import {
  attachStreamToWorkout,
  type WorkoutStreamSeriesField
} from '../../../utils/repositories/workoutStreamRepository'
import { lttb } from '../../../utils/analytics/lttb'
import {
  calculateVirtualStream,
  hasCrankTorque,
  type VirtualField
} from '../../../utils/analytics/virtual-streams'
import { DEFAULT_W_PRIME } from '../../../utils/performance-metrics'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { formatAlignmentLabel } from '../../../utils/analytics/format-alignment-label'
import { lapSplitsForAthlete } from '../../../utils/pacing'
import { metresPerSecondToKmh } from '../../../../shared/units'
import { percentCompleteAxis } from '../../../utils/analytics/percent-complete'
import { formatUserDate } from '../../../utils/date'
import { hasReading, toStreamReadings } from '../../../../shared/stream-readings'
import { findWorkoutFtp } from '../../../utils/workout-ftp'
import { measuredPower } from '../../../../shared/power-gaps'
import { measuredAltitude } from '../../../../shared/altitude-gaps'
import { toCanonicalCadenceStream } from '../../../../shared/cadence'
import { estimatePauseGapSeconds, sampleCoverageSeconds } from '../../../../shared/sample-clock'

const schema = z.object({
  analysis: z.object({
    type: z.literal('single_workout'),
    mode: z.literal('stream'),
    workoutId: z.string().min(1),
    alignment: z.enum(['elapsed_time', 'distance', 'percent_complete']).default('elapsed_time'),
    field: z.string().default('watts'), // Can be raw field or virtual field
    fields: z.array(z.string()).max(4).optional(),
    limit: z.number().int().min(10).max(2000).default(1000),
    range: z
      .object({
        start: z.number(),
        end: z.number(),
        alignment: z.enum(['elapsed_time', 'distance', 'percent_complete']).default('elapsed_time')
      })
      .nullable()
      .optional()
  })
})

/** Semantic color for each stream field */
const STREAM_FIELD_COLORS: Record<string, ChartColor> = {
  watts: 'blue',
  heartrate: 'red',
  cadence: 'green',
  velocity: 'purple',
  altitude: 'gray',
  grade: 'amber',
  torque: 'cyan',
  vam: 'orange',
  w_balance: 'indigo',
  power_hr_ratio: 'pink'
}

/** Fields that look better with an area fill under the curve */
const FILL_FIELDS = new Set(['altitude', 'w_balance'])

function toNumberArray(stream: unknown): number[] {
  if (!Array.isArray(stream)) return []
  return stream.map((value) => {
    const numeric = Number(value)
    return Number.isNaN(numeric) ? 0 : numeric
  })
}

function formatFieldLabel(field: string) {
  return field
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * The sampled points, plus a missing sample wherever sampling would join two readings that have a gap
 * between them.
 */
function keepGaps<T extends { index?: number }>(
  all: T[],
  sampled: T[],
  series: (number | null)[][]
): T[] {
  if (sampled.length === all.length) return sampled
  const kept = new Set(sampled)
  let from = 0
  for (let to = 1; to < all.length; to++) {
    if (!kept.has(all[to]!)) continue
    for (const values of series) {
      const isMissing = (point: T) => values[point.index!] == null
      if (isMissing(all[from]!) || isMissing(all[to]!)) continue
      for (let i = from + 1; i < to; i++) {
        if (!isMissing(all[i]!)) continue
        kept.add(all[i]!)
        break
      }
    }
    from = to
  }
  return all.filter((point) => kept.has(point))
}

/**
 * The sampled points of one series, with the outages that its line must not cross: pairs of readings,
 * as positions among the points. The line goes on over a shorter gap, such as a lost sample. What is
 * short depends on how often the device records. A reading that no line reaches gets a dot.
 */
function drawSeries<T extends { index?: number }>(
  sampled: T[],
  values: (number | null)[],
  times: number[]
) {
  const timeAt = (i: number) => (times.length === values.length ? times[i]! : i)
  const longestGap = estimatePauseGapSeconds(values.map((_, i) => timeAt(i)))
  const readings = sampled.flatMap(({ index }, position) =>
    values[index!] == null ? [] : [{ index: index!, position }]
  )
  const crossesOutage = (from: number, to: number) => {
    let latest = from
    for (let i = from + 1; i <= to; i++) {
      if (values[i] == null) continue
      if (i - latest > 1 && timeAt(i) - timeAt(latest) > longestGap) return true
      latest = i
    }
    return false
  }

  const outages: [from: number, to: number][] = []
  const pointRadius = sampled.map(() => 0)
  let isReached = false
  readings.forEach(({ index, position }, i) => {
    const next = readings[i + 1]
    const reachesNext = Boolean(next) && !crossesOutage(index, next!.index)
    if (next && !reachesNext) outages.push([position, next.position])
    if (!isReached && !reachesNext) pointRadius[position] = 3
    isReached = reachesNext
  })
  return { outages, pointRadius: pointRadius.includes(3) ? pointRadius : 0 }
}

/**
 * The average of the last `windowSeconds`, each sample weighted by the time it stands for.
 * Samples without a reading don't count; a window without any has no average.
 */
function rollingAverage(
  values: (number | null)[],
  times: number[],
  windowSeconds: number
): (number | null)[] {
  const covered = sampleCoverageSeconds(times)
  const result: (number | null)[] = new Array(values.length).fill(null)
  let sum = 0
  let total = 0
  let start = 0
  const add = (i: number, sign: 1 | -1) => {
    const value = values[i] ?? null
    const seconds = covered[i] ?? 0
    if (value === null || seconds <= 0) return
    sum += sign * value * seconds
    total += sign * seconds
  }

  for (let i = 0; i < values.length; i++) {
    add(i, 1)
    while (start < i && times[start]! <= times[i]! - windowSeconds) add(start++, -1)
    // The oldest sample can reach back past the window; only its part inside counts
    const oldest = values[start] ?? null
    const outside =
      oldest === null
        ? 0
        : Math.max(0, (covered[start] ?? 0) - (times[start]! - times[i]! + windowSeconds))
    // Whole seconds, so that what is subtracted again leaves no rounding dust behind.
    if (total - outside > 0.5) {
      result[i] = Math.round((sum - (oldest ?? 0) * outside) / (total - outside))
    }
  }

  return result
}

/**
 * Build lap-band box annotations from lapSplits for interval shading.
 * Returns alternating shaded bands for each lap.
 */
function buildLapAnnotations(
  lapSplits: any[],
  alignment: 'elapsed_time' | 'distance' | 'percent_complete',
  totalTime: number,
  totalDistance: number
): Record<string, any> {
  if (!lapSplits.length) return {}

  // Compute cumulative start/end in the alignment axis
  const annotations: Record<string, any> = {}
  let cursor = 0
  let elapsed = 0

  for (let i = 0; i < lapSplits.length; i++) {
    const split = lapSplits[i]
    // Laps leave out pauses, the axis has them.
    const duration = split.endTime
      ? split.endTime - elapsed
      : Number(split.time ?? split.duration ?? split.elapsedTime ?? split.elapsed_time ?? 0) || 0
    elapsed += duration
    const distance = Number(split.distance ?? split.distanceMeters ?? 0) || 0

    const lapStart = cursor
    const lapEnd =
      cursor +
      (alignment === 'distance'
        ? distance
        : alignment === 'elapsed_time'
          ? duration
          : totalTime > 0
            ? (duration / totalTime) * 100
            : 0)

    cursor = lapEnd

    // Only shade every other lap for a zebra effect
    if (i % 2 === 0) continue

    annotations[`lap-band-${i}`] = {
      type: 'box',
      xMin: lapStart,
      xMax: lapEnd,
      backgroundColor: 'rgba(148, 163, 184, 0.06)',
      borderColor: 'rgba(148, 163, 184, 0)',
      borderWidth: 0
    }
  }

  return annotations
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)
  const result = schema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid workout explorer stream configuration',
      data: result.error.issues
    })
  }

  const { analysis } = result.data
  const rawFields = ['watts', 'heartrate', 'cadence', 'velocity', 'altitude', 'grade']
  const requestedFields =
    Array.isArray(analysis.fields) && analysis.fields.length > 0
      ? analysis.fields
      : [analysis.field]

  const requiredSeries = new Set<WorkoutStreamSeriesField>(['time', 'latlng', 'lapSplits'])
  if (
    analysis.alignment === 'distance' ||
    analysis.range?.alignment === 'distance' ||
    user.distanceUnits === 'Miles'
  ) {
    requiredSeries.add('distance')
  }
  for (const field of requestedFields) {
    if (rawFields.includes(field)) {
      requiredSeries.add(field as WorkoutStreamSeriesField)
    } else if (field === 'torque') {
      requiredSeries.add('watts')
      requiredSeries.add('cadence')
    } else if (field === 'vam') {
      requiredSeries.add('altitude')
    } else if (field === 'decoupling_ratio' || field === 'power_hr_ratio') {
      requiredSeries.add('watts')
      requiredSeries.add('heartrate')
    } else if (field === 'w_balance') {
      requiredSeries.add('watts')
    }
  }
  // Tells where the power meter was off, see `measuredPower`
  if (requiredSeries.has('watts')) requiredSeries.add('extrasMeta')

  // Always load sport settings when power or HR fields are requested (needed for FTP/LTHR annotations)
  const needsSportSettings =
    requestedFields.some((field) => !rawFields.includes(field)) ||
    requestedFields.includes('watts') ||
    requestedFields.includes('heartrate') ||
    requestedFields.includes('w_balance')

  // 1. Fetch Workout and Streams
  const workoutRecord = await getAccessibleWorkout(
    getAnalyticsViewer(user.id, event.context?.session),
    analysis.workoutId,
    {
      select: {
        id: true,
        userId: true,
        title: true,
        date: true,
        type: true,
        source: true,
        ftp: true,
        wPrime: true,
        user: { select: { name: true, timezone: true } }
      }
    }
  )

  if (!workoutRecord) {
    throw createError({ statusCode: 404, statusMessage: 'Workout streams not found' })
  }

  // FTP and LTHR are the workout owner's, not those of the coach viewing it.
  const [workout, sportSettings] = await Promise.all([
    attachStreamToWorkout(workoutRecord, { series: [...requiredSeries] }),
    needsSportSettings
      ? sportSettingsRepository.getForActivityType(
          workoutRecord.userId,
          workoutRecord.type || 'Cycling'
        )
      : Promise.resolve(null)
  ])

  if (!workout.streams) {
    throw createError({ statusCode: 404, statusMessage: 'Workout streams not found' })
  }

  const rawStreams = {
    time: toNumberArray(workout.streams.time),
    distance: toNumberArray(workout.streams.distance),
    watts: measuredPower(workout.streams),
    heartrate: toNumberArray(workout.streams.heartrate),
    cadence: toNumberArray(workout.streams.cadence),
    velocity: toNumberArray(workout.streams.velocity),
    altitude: toNumberArray(workout.streams.altitude),
    grade: toNumberArray(workout.streams.grade)
  }

  // The one of the workout's day, not today's
  const ftp = sportSettings ? await findWorkoutFtp(workoutRecord.userId, workoutRecord) : null
  const lthr = sportSettings?.lthr || null
  const wPrime = workoutRecord.wPrime || sportSettings?.wPrime || DEFAULT_W_PRIME

  function resolveFieldValues(field: string): (number | null)[] {
    if (rawFields.includes(field)) {
      const stored = (workout!.streams as any)[field]
      let values = toStreamReadings(
        field === 'watts'
          ? rawStreams.watts
          : field === 'altitude'
            ? measuredAltitude(stored)
            : stored,
        field
      )
      if (field === 'velocity') {
        // The velocity stream is persisted in m/s; the explorer charts km/h.
        values = values.map((v) => (v === null ? null : Number(metresPerSecondToKmh(v).toFixed(1))))
      }
      if (field === 'cadence') {
        values = toCanonicalCadenceStream(values, workout!.type)
      }
      return values
    }

    if (field === 'torque' && !hasCrankTorque(workout!.type)) return []

    return calculateVirtualStream(field as VirtualField, rawStreams, {
      ftp: ftp || undefined,
      w_prime: wPrime
    })
  }

  const fieldSeries = requestedFields.map((field) => ({
    field,
    values: resolveFieldValues(field)
  }))
  const primarySeries = fieldSeries[0]
  const values = primarySeries?.values || []

  if (!hasReading(values)) {
    return {
      labels: [],
      datasets: [],
      unsupportedReason:
        primarySeries?.field === 'w_balance' && !ftp && rawStreams.watts.some((w) => w! > 0)
          ? "Set an FTP to see the W' balance of this workout."
          : `No ${analysis.field} data was available for this workout.`
    }
  }

  // 3. Resolve Alignment Axis
  const axisFor = (alignment: typeof analysis.alignment) => {
    if (alignment === 'elapsed_time') return rawStreams.time
    if (alignment === 'distance') return rawStreams.distance
    return percentCompleteAxis(rawStreams.time, values.length)
  }
  const axis = axisFor(analysis.alignment)

  interface Point {
    x: number
    /** Null where the sensor sent nothing. */
    y: number | null
    /** Position in the raw streams; x values repeat while the athlete stands still. */
    index?: number
    lat?: number
    lng?: number
  }

  const latlng = workout.streams.latlng as any[]
  const fullPrimaryPoints: Point[] = axis.map((x, i) => {
    const point: Point = { x, y: values[i] ?? null, index: i }
    const coord = Array.isArray(latlng) ? latlng[i] : null
    if (Array.isArray(coord) && coord.length >= 2) {
      point.lat = coord[0]
      point.lng = coord[1]
    }
    return point
  })
  // A range keeps its own unit, which may differ from the chart's axis.
  const { range } = analysis
  const rangeAxis = range ? axisFor(range.alignment) : []
  const filteredPrimaryPoints = range
    ? fullPrimaryPoints.filter((_, i) => rangeAxis[i]! >= range.start && rangeAxis[i]! <= range.end)
    : fullPrimaryPoints
  // A gap has no height of its own to pick samples by, so it counts at the reading before it.
  let latestReading = values.find((value) => value !== null) ?? 0
  const samplingHeights = values.map((value) => (latestReading = value ?? latestReading))
  const isSingleField = fieldSeries.length === 1
  const primaryField = primarySeries?.field || analysis.field
  // The 30s average that a single power or heart rate chart adds
  const smoothed =
    isSingleField && (primaryField === 'watts' || primaryField === 'heartrate')
      ? rollingAverage(primarySeries!.values, rawStreams.time, 30)
      : null
  const sampledPrimaryPoints = keepGaps(
    filteredPrimaryPoints,
    lttb(
      filteredPrimaryPoints,
      analysis.limit,
      (p) => p.x,
      (p) => samplingHeights[p.index!] ?? 0
    ),
    [...fieldSeries.map((series) => series.values), ...(smoothed ? [smoothed] : [])].filter(
      hasReading
    )
  )

  const athleteLabel = workout.user?.name || 'Athlete'
  // 4. Build datasets
  const datasets: any[] = fieldSeries
    .filter((series) => hasReading(series.values))
    .map((series) => {
      const points = sampledPrimaryPoints.map(({ x, index }) => {
        const originalIndex = index!
        const point: Point = {
          x,
          y: series.values[originalIndex] ?? null
        }

        const coord = Array.isArray(latlng) ? latlng[originalIndex] : null
        if (Array.isArray(coord) && coord.length >= 2) {
          point.lat = coord[0]
          point.lng = coord[1]
        }

        return point
      })

      const color = STREAM_FIELD_COLORS[series.field] || 'blue'
      const shouldFill = isSingleField && FILL_FIELDS.has(series.field)

      return {
        label: `${formatFieldLabel(series.field)} · ${formatUserDate(workoutRecord!.date, workout.user?.timezone || 'UTC', 'MMM d')} · ${workout.title} · ${athleteLabel}`,
        data: points,
        type: 'line',
        showLine: true,
        ...drawSeries(sampledPrimaryPoints, series.values, rawStreams.time),
        color,
        borderColor: color,
        fill: shouldFill ? 'origin' : false
      }
    })

  // 5. Rolling 30s average for single-field power or HR
  if (smoothed) {
    // Sample the smoothed series at the same x positions
    const smoothedPoints = sampledPrimaryPoints.map(({ x, index }) => ({
      x,
      y: smoothed[index!] ?? null
    }))

    const color = STREAM_FIELD_COLORS[primaryField] || 'blue'
    datasets.push({
      label: `30s Avg · ${formatFieldLabel(primaryField)}`,
      data: smoothedPoints,
      type: 'line',
      showLine: true,
      ...drawSeries(sampledPrimaryPoints, smoothed, rawStreams.time),
      borderWidth: 2.5,
      color,
      borderColor: color,
      tension: 0.4,
      fill: false,
      opacity: 0.9
    })
  }

  // 6. Build reference line annotations (FTP, LTHR, W' zero)
  const annotations: any[] = []

  if (isSingleField) {
    if (primaryField === 'watts' && ftp) {
      annotations.push({
        type: 'line',
        scaleID: 'y',
        value: ftp,
        label: `FTP ${ftp}W`,
        borderColor: 'amber',
        borderDash: [6, 4]
      })
    }

    if (primaryField === 'heartrate' && lthr) {
      annotations.push({
        type: 'line',
        scaleID: 'y',
        value: lthr,
        label: `LTHR ${lthr} bpm`,
        borderColor: 'red',
        borderDash: [6, 4]
      })
    }

    if (primaryField === 'w_balance') {
      annotations.push({
        type: 'line',
        scaleID: 'y',
        value: 0,
        label: 'Depleted',
        borderColor: 'red',
        borderDash: [4, 4]
      })
      if (wPrime) {
        annotations.push({
          type: 'line',
          scaleID: 'y',
          value: wPrime * 0.2,
          label: 'Danger zone',
          borderColor: 'amber',
          borderDash: [4, 4]
        })
      }
    }
  }

  // 7. Lap band shading from lapSplits
  const lapSplits = lapSplitsForAthlete(workout.streams, user.distanceUnits, workout.type) ?? []
  const totalTime = rawStreams.time[rawStreams.time.length - 1] ?? 0
  const totalDistance = rawStreams.distance[rawStreams.distance.length - 1] ?? 0
  const lapAnnotations = buildLapAnnotations(
    lapSplits,
    analysis.alignment,
    totalTime,
    totalDistance
  )

  return {
    labels: sampledPrimaryPoints.map((p) =>
      formatAlignmentLabel(p.x, analysis.alignment, user.distanceUnits)
    ),
    datasets,
    annotations,
    lapAnnotations,
    // Metadata for frontend map/interaction
    meta: {
      field: analysis.field,
      fields: requestedFields,
      alignment: analysis.alignment,
      workoutId: analysis.workoutId,
      hasGPS: Array.isArray(latlng) && latlng.length > 0
    }
  }
})
