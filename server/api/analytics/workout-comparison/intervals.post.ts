import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import { assertWorkoutComparisonAccess } from '../../../utils/analyticsScope'
import { prisma } from '../../../utils/db'
import { attachStreamsToWorkouts } from '../../../utils/repositories/workoutStreamRepository'
import { getLapMetricValues, withAthleteSplits } from '../../../utils/analytics/lap-metrics'
import { formatUserDate } from '../../../utils/date'

const schema = z.object({
  comparison: z.object({
    type: z.literal('workouts'),
    mode: z.literal('interval'),
    workoutIds: z.array(z.string().min(1)).min(2),
    alignment: z.literal('lap_index').default('lap_index'),
    field: z.enum(['avgPower', 'avgHr', 'duration', 'distance']).default('avgPower')
  })
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)
  const result = schema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid interval comparison configuration',
      data: result.error.issues
    })
  }

  const comparison = result.data.comparison
  const workoutIds = await assertWorkoutComparisonAccess(
    getAnalyticsViewer(user.id, event.context?.session),
    comparison.workoutIds
  )

  // CW-379: `streams` only covers the legacy V1 table, so lap comparison came
  // back "no comparable lap data" for V2-only workouts. `lapSplits` is an
  // optional column, so it has to be requested explicitly on top of the
  // repository's baseline (which has the time, power and heart rate series).
  const workoutRecords = await prisma.workout.findMany({
    where: { id: { in: workoutIds } },
    select: {
      id: true,
      title: true,
      type: true,
      date: true,
      rawJson: true,
      user: { select: { name: true, timezone: true } }
    }
  })

  const workouts = await attachStreamsToWorkouts(workoutRecords, {
    fields: [
      'lapSplits',
      'distance',
      ...(comparison.field === 'avgPower' ? ['extrasMeta' as const] : [])
    ]
  })

  const byId = new Map(workouts.map((workout) => [workout.id, workout]))
  const ordered = workoutIds.map((id) => byId.get(id)).filter(Boolean)

  const series = ordered
    .map((workout: any) => {
      const values = getLapMetricValues(
        withAthleteSplits(workout, user.distanceUnits),
        comparison.field
      )
      if (values.length === 0) return null

      return {
        label: `${formatUserDate(workout.date, workout.user?.timezone || 'UTC', 'MMM d')} · ${workout.title} · ${workout.user?.name || 'Athlete'}`,
        values
      }
    })
    .filter(Boolean)

  if (series.length === 0) {
    return {
      labels: [],
      datasets: [],
      unsupportedReason: 'No comparable lap or split data was available for the selected workouts.'
    }
  }

  const maxIntervals = series.reduce((max, current: any) => Math.max(max, current.values.length), 0)
  const labels = Array.from({ length: maxIntervals }, (_, index) => `Lap ${index + 1}`)

  return {
    labels,
    datasets: series.map((entry: any) => ({
      label: entry.label,
      data: labels.map((_, index) => entry.values[index] ?? null),
      type: 'line'
    }))
  }
})
