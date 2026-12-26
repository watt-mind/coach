import { prisma } from '../../../../utils/db'
import { requireAuth } from '../../../../utils/auth-guard'
import { getUserNutritionSettings } from '../../../../utils/nutrition/settings'
import { calculateFuelingStrategy } from '../../../../utils/nutrition-domain'
import { getUserTimezone } from '../../../../utils/date'
import { bodyMetricResolver } from '../../../../utils/services/bodyMetricResolver'
import { metabolicService } from '../../../../utils/services/metabolicService'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Get planned workout fueling prep',
    description: 'Returns a fueling plan for a planned workout. Bearer `nutrition:read`.',
    security: [{ bearerAuth: [] }]
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:read'])

  const workoutId = getRouterParam(event, 'id')
  if (!workoutId) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const userId = user.id
  if ((user.nutritionTrackingEnabled ?? true) === false) {
    return {
      workoutId,
      fuelingPlan: null
    }
  }

  const [workout, timezone, settings, effectiveWeight] = await Promise.all([
    prisma.plannedWorkout.findFirst({
      where: {
        id: workoutId,
        userId
      },
      omit: {
        rawJson: true
      }
    }),
    user.timezone ? Promise.resolve(user.timezone) : getUserTimezone(userId),
    getUserNutritionSettings(userId),
    bodyMetricResolver.resolveEffectiveWeight(userId, {
      weight: user.weight,
      weightSourceMode: (user as any).weightSourceMode
    })
  ])

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  const profile = metabolicService.buildFuelingProfile(
    settings,
    effectiveWeight.value || 75,
    user.ftp || 0
  )
  // The strategy of the session itself, which a skipped one has as well
  const [context] = metabolicService.resolveDayWorkoutContexts(
    [],
    [{ ...workout, completionStatus: 'PENDING' }],
    timezone
  )

  const fuelingPlan = calculateFuelingStrategy(profile, context)

  return {
    workoutId,
    fuelingPlan
  }
})
