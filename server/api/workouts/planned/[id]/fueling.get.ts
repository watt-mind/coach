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
  const workout = await prisma.plannedWorkout.findFirst({
    where: {
      id: workoutId,
      userId
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  const [dbUser, timezone] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { weight: true, weightSourceMode: true, ftp: true, nutritionTrackingEnabled: true }
    }),
    getUserTimezone(userId)
  ])

  if ((dbUser?.nutritionTrackingEnabled ?? true) === false) {
    return {
      workoutId,
      fuelingPlan: null
    }
  }
  const settings = await getUserNutritionSettings(userId)
  const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
    weight: dbUser?.weight,
    weightSourceMode: dbUser?.weightSourceMode
  })

  const profile = metabolicService.buildFuelingProfile(
    settings,
    effectiveWeight.value || 75,
    dbUser?.ftp || 0
  )
  const [context] = metabolicService.resolveDayWorkoutContexts([], [workout], timezone)

  const fuelingPlan = calculateFuelingStrategy(profile, context)

  return {
    workoutId,
    fuelingPlan
  }
})
