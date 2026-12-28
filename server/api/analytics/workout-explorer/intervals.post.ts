import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import { getAccessibleWorkout } from '../../../utils/analyticsScope'
import {
  attachStreamToWorkout,
  type WorkoutStreamSeriesField
} from '../../../utils/repositories/workoutStreamRepository'
import { getLapMetricValues, withAthleteSplits } from '../../../utils/analytics/lap-metrics'
import { formatUserDate } from '../../../utils/date'

const schema = z.object({
  analysis: z.object({
    type: z.literal('single_workout'),
    mode: z.literal('interval'),
    workoutId: z.string().min(1),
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
      statusMessage: 'Invalid workout explorer interval configuration',
      data: result.error.issues
    })
  }

  const analysis = result.data.analysis
  // CW-379: `streams` is the legacy V1 relation only -- V2-only workouts fell
  // through to "no comparable lap data". attachStreamToWorkout reads V2 first
  // and falls back to V1.
  const workoutRecord = await getAccessibleWorkout(
    getAnalyticsViewer(user.id, event.context?.session),
    analysis.workoutId,
    {
      select: {
        id: true,
        title: true,
        type: true,
        date: true,
        rawJson: true,
        user: { select: { name: true, timezone: true } }
      }
    }
  )

  if (!workoutRecord) {
    throw createError({ statusCode: 404, statusMessage: 'Workout not found' })
  }

  const requiredSeries: WorkoutStreamSeriesField[] =
    analysis.field === 'avgPower'
      ? ['lapSplits', 'time', 'distance', 'watts', 'extrasMeta']
      : analysis.field === 'avgHr'
        ? ['lapSplits', 'time', 'distance', 'heartrate']
        : ['lapSplits', 'time', 'distance']
  const workout = await attachStreamToWorkout(workoutRecord, { series: requiredSeries })

  const values = getLapMetricValues(withAthleteSplits(workout, user.distanceUnits), analysis.field)
  if (values.length === 0) {
    return {
      labels: [],
      datasets: [],
      unsupportedReason: 'No comparable lap or split data was available for this workout.'
    }
  }

  const labels = Array.from({ length: values.length }, (_, index) => `Lap ${index + 1}`)
  const athleteLabel = workout.user?.name || 'Athlete'

  return {
    labels,
    datasets: [
      {
        label: `${formatUserDate(workout.date, workout.user?.timezone || 'UTC', 'MMM d')} · ${workout.title} · ${athleteLabel}`,
        data: labels.map((_, index) => values[index] ?? null),
        type: 'line'
      }
    ]
  }
})
