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
import { calculateVirtualStream, type VirtualField } from '../../../utils/analytics/virtual-streams'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { findWorkoutFtp, usesGeneralFtp } from '../../../utils/workout-ftp'
import { formatAlignmentLabel } from '../../../utils/analytics/format-alignment-label'
import { metresPerSecondToKmh } from '../../../../shared/units'
import { percentCompleteAxis } from '../../../utils/analytics/percent-complete'
import { formatUserDate } from '../../../utils/date'
import { toCanonicalCadenceStream } from '../../../../shared/cadence'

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
 * Compute a simple rolling average over a numeric array.
 * windowSec is in seconds; sampleInterval is the average time per sample.
 */
function rollingAverage(values: number[], windowSize: number): number[] {
  const result: number[] = new Array(values.length).fill(null)
  let sum = 0

  for (let i = 0; i < values.length; i++) {
    sum += values[i] ?? 0
    if (i >= windowSize) sum -= values[i - windowSize] ?? 0
    const count = Math.min(i + 1, windowSize)
    result[i] = Math.round(sum / count)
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
  if (analysis.alignment === 'distance' || analysis.range?.alignment === 'distance') {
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
    watts: toNumberArray(workout.streams.watts),
    heartrate: toNumberArray(workout.streams.heartrate),
    cadence: toNumberArray(workout.streams.cadence),
    velocity: toNumberArray(workout.streams.velocity),
    altitude: toNumberArray(workout.streams.altitude),
    grade: toNumberArray(workout.streams.grade)
  }

  // Power of another sport is not measured against the cycling FTP
  const ftp = !needsSportSettings
    ? null
    : usesGeneralFtp(workoutRecord.type)
      ? sportSettings?.ftp || null
      : await findWorkoutFtp(workoutRecord.userId, workoutRecord)
  const lthr = sportSettings?.lthr || null
  const wPrime = sportSettings?.wPrime || 20000

  function resolveFieldValues(field: string) {
    if (rawFields.includes(field)) {
      let values = rawStreams[field as keyof typeof rawStreams] || []
      if (field === 'velocity') {
        // The velocity stream is persisted in m/s; the explorer charts km/h.
        values = values.map((v) => Number(metresPerSecondToKmh(v).toFixed(1)))
      }
      if (field === 'cadence') {
        values = toCanonicalCadenceStream(values, workout!.type)
      }
      return values
    }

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

  if (values.length === 0) {
    return {
      labels: [],
      datasets: [],
      unsupportedReason:
        primarySeries?.field === 'w_balance' && !ftp && rawStreams.watts.some((w) => w > 0)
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
    y: number
    /** Position in the raw streams; x values repeat while the athlete stands still. */
    index?: number
    lat?: number
    lng?: number
  }

  const latlng = workout.streams.latlng as any[]
  const fullPrimaryPoints: Point[] = axis.map((x, i) => {
    const point: Point = { x, y: values[i] || 0, index: i }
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
  const sampledPrimaryPoints = lttb(
    filteredPrimaryPoints,
    analysis.limit,
    (p) => p.x,
    (p) => p.y
  )

  const athleteLabel = workout.user?.name || 'Athlete'
  const isSingleField = fieldSeries.length === 1
  const primaryField = primarySeries?.field || analysis.field

  // 4. Build datasets
  const datasets: any[] = fieldSeries
    .filter((series) => series.values.length > 0)
    .map((series) => {
      const points = sampledPrimaryPoints.map(({ x, index }) => {
        const originalIndex = index!
        const point: Point = {
          x,
          y: series.values[originalIndex] || 0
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
        pointRadius: 0,
        color,
        borderColor: color,
        fill: shouldFill ? 'origin' : false
      }
    })

  // 5. Rolling 30s average for single-field power or HR
  if (isSingleField && (primaryField === 'watts' || primaryField === 'heartrate')) {
    const rawFieldValues = primarySeries!.values
    const timeStream = rawStreams.time
    const avgSampleInterval =
      timeStream.length > 1
        ? (timeStream[timeStream.length - 1]! - timeStream[0]!) / (timeStream.length - 1)
        : 1
    const windowSize = Math.max(5, Math.round(30 / avgSampleInterval))
    const smoothed = rollingAverage(rawFieldValues, windowSize)

    // Sample the smoothed series at the same x positions
    const smoothedPoints = sampledPrimaryPoints.map(({ x, index }) => ({
      x,
      y: smoothed[index!] ?? 0
    }))

    const color = STREAM_FIELD_COLORS[primaryField] || 'blue'
    datasets.push({
      label: `30s Avg · ${formatFieldLabel(primaryField)}`,
      data: smoothedPoints,
      type: 'line',
      showLine: true,
      pointRadius: 0,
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
  const lapSplits = Array.isArray(workout.streams.lapSplits) ? workout.streams.lapSplits : []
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
