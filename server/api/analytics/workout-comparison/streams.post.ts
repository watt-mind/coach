import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import { assertWorkoutComparisonAccess } from '../../../utils/analyticsScope'
import { prisma } from '../../../utils/db'
import {
  workoutStreamRepository,
  type WorkoutStreamOptionalField
} from '../../../utils/repositories/workoutStreamRepository'
import { drawSeries } from '../../../utils/analytics/stream-outages'
import { lttb } from '../../../utils/analytics/lttb'
import { formatAlignmentLabel } from '../../../utils/analytics/format-alignment-label'
import { metresPerSecondToKmh } from '../../../../shared/units'
import { formatUserDate } from '../../../utils/date'
import { percentCompleteAxis } from '../../../utils/analytics/percent-complete'
import { hasReading, toStreamReadings } from '../../../../shared/stream-readings'
import { measuredAltitude } from '../../../../shared/altitude-gaps'
import { measuredPower } from '../../../../shared/power-gaps'
import { toCanonicalCadenceStream } from '../../../../shared/cadence'
import { MAX_COMPARED_WORKOUTS } from '../../../../shared/workout-comparison'

const schema = z.object({
  comparison: z.object({
    type: z.literal('workouts'),
    mode: z.literal('stream'),
    workoutIds: z.array(z.string().min(1)).min(2).max(MAX_COMPARED_WORKOUTS),
    alignment: z.enum(['elapsed_time', 'distance', 'percent_complete']).default('elapsed_time'),
    field: z
      .enum(['watts', 'heartrate', 'cadence', 'velocity', 'altitude', 'grade'])
      .default('watts')
  })
})

function toNumberArray(stream: unknown) {
  if (!Array.isArray(stream)) return []
  return stream
    .map((value) => {
      const numeric = Number(value)
      return Number.isNaN(numeric) ? null : numeric
    })
    .filter((value): value is number => value !== null)
}

function resolveAlignedSeries(
  workoutStream: any,
  field: 'watts' | 'heartrate' | 'cadence' | 'velocity' | 'altitude' | 'grade',
  alignment: 'elapsed_time' | 'distance' | 'percent_complete',
  distanceUnits?: string | null,
  workoutType?: string | null
) {
  const rawValues = toStreamReadings(
    field === 'watts'
      ? measuredPower(workoutStream ?? {})
      : field === 'altitude'
        ? measuredAltitude(workoutStream?.altitude)
        : workoutStream?.[field],
    field
  )
  const valueStream =
    field === 'cadence' ? toCanonicalCadenceStream(rawValues, workoutType) : rawValues
  if (!hasReading(valueStream)) return null

  const time = toNumberArray(workoutStream?.time)
  let axisStream: number[] = []

  if (alignment === 'elapsed_time') {
    axisStream = time
  } else if (alignment === 'distance') {
    axisStream = toNumberArray(workoutStream?.distance)
  } else {
    axisStream = percentCompleteAxis(time, valueStream.length)
  }

  if (axisStream.length === 0) return null

  const readings: number[] = []
  for (let i = 0; i < Math.min(axisStream.length, valueStream.length); i++) {
    if (valueStream[i] != null) readings.push(i)
  }
  if (!readings.length) return null
  const indices = lttb(
    readings,
    180,
    (i) => axisStream[i]!,
    (i) => valueStream[i]!
  )
  const sampledAxis = indices.map((index) => axisStream[index] ?? 0)
  const sampledValues = indices.map((index) => {
    const value = valueStream[index] ?? null
    if (value === null || field !== 'velocity') return value
    // The velocity stream is persisted in m/s; the page charts km/h.
    return Number(metresPerSecondToKmh(value).toFixed(1))
  })

  return {
    ...drawSeries(indices, valueStream, time),
    labels: sampledAxis.map((value) => formatAlignmentLabel(value, alignment, distanceUnits)),
    points: sampledAxis.map((value, index) => ({
      x: Number(value.toFixed(2)),
      y: sampledValues[index] ?? null
    }))
  }
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)
  const result = schema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid stream comparison configuration',
      data: result.error.issues
    })
  }

  const comparison = result.data.comparison
  const workoutIds = await assertWorkoutComparisonAccess(
    getAnalyticsViewer(user.id, event.context?.session),
    comparison.workoutIds
  )

  // Time, watts, heart rate and velocity come with every read.
  const optionalFields: WorkoutStreamOptionalField[] = []
  if (comparison.alignment === 'distance') optionalFields.push('distance')
  // Tells where the power meter was off, see `measuredPower`
  if (comparison.field === 'watts') optionalFields.push('extrasMeta')
  if (
    comparison.field === 'cadence' ||
    comparison.field === 'altitude' ||
    comparison.field === 'grade'
  ) {
    optionalFields.push(comparison.field)
  }

  const [workouts, streamMap] = await Promise.all([
    prisma.workout.findMany({
      where: { id: { in: workoutIds } },
      select: {
        id: true,
        title: true,
        date: true,
        type: true,
        user: { select: { name: true, timezone: true } }
      }
    }),
    workoutStreamRepository.findManyByWorkoutIds(
      workoutIds,
      // An empty `fields` list would only test for presence.
      optionalFields.length ? { fields: optionalFields } : { baselineOnly: true }
    )
  ])

  const byId = new Map(workouts.map((workout) => [workout.id, workout]))
  const ordered = workoutIds.map((id) => byId.get(id)).filter(Boolean)

  const resolvedSeries = ordered
    .map((workout: any) => {
      const series = resolveAlignedSeries(
        streamMap.get(workout.id) ?? null,
        comparison.field,
        comparison.alignment,
        user.distanceUnits,
        workout.type
      )
      if (!series) return null

      return {
        label: `${formatUserDate(workout.date, workout.user?.timezone || 'UTC', 'MMM d')} · ${workout.title} · ${workout.user?.name || 'Athlete'}`,
        ...series
      }
    })
    .filter(Boolean)

  if (resolvedSeries.length === 0) {
    return {
      labels: [],
      datasets: [],
      unsupportedReason: `No ${comparison.field} stream data was available for the selected workouts.`
    }
  }

  const labels = resolvedSeries.reduce<string[]>(
    (longest, series: any) => (series.labels.length > longest.length ? series.labels : longest),
    []
  )

  return {
    labels,
    datasets: resolvedSeries.map((series: any) => ({
      label: series.label,
      data: series.points,
      type: 'line',
      showLine: true,
      pointRadius: series.pointRadius,
      outages: series.outages
    }))
  }
})
