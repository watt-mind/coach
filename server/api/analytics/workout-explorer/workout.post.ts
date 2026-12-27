import { WORKOUT_LOAD_SELECT, withTssOrigin } from '../../../../shared/training-load'
import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import { getAccessibleWorkout } from '../../../utils/analyticsScope'

const schema = z.object({
  workoutId: z.string().min(1)
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)
  const result = schema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid workout explorer selection',
      data: result.error.issues
    })
  }

  const workout = await getAccessibleWorkout(
    getAnalyticsViewer(user.id, event.context?.session),
    result.data.workoutId,
    {
      select: {
        id: true,
        userId: true,
        title: true,
        type: true,
        date: true,
        durationSec: true,
        elapsedTimeSec: true,
        distanceMeters: true,
        elevationGain: true,
        ...WORKOUT_LOAD_SELECT,
        averageWatts: true,
        maxWatts: true,
        normalizedPower: true,
        averageHr: true,
        maxHr: true,
        averageCadence: true,
        maxCadence: true,
        averageSpeed: true,
        calories: true,
        intensity: true,
        kilojoules: true,
        efficiencyFactor: true,
        decoupling: true,
        powerHrRatio: true,
        workAboveFtp: true,
        user: {
          select: {
            name: true,
            image: true
          }
        }
      }
    }
  )

  if (!workout) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Workout not found'
    })
  }

  return {
    ...withTssOrigin(workout),
    source: workout.source,
    athleteName: workout.user?.name || 'Athlete'
  }
})
