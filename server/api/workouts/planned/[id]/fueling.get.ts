import { prisma } from '../../../../utils/db'
import { requireAuth } from '../../../../utils/auth-guard'
import { getUserNutritionSettings } from '../../../../utils/nutrition/settings'
import {
  calculateFuelingStrategy,
  FUELING_SPORT_SETTINGS_SELECT
} from '../../../../utils/nutrition-domain'
import { getUserTimezone } from '../../../../utils/date'
import { bodyMetricResolver } from '../../../../utils/services/bodyMetricResolver'
import { hasNoDuration } from '../../../../utils/planned-workout-kind'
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

  const [workout, timezone, settings, effectiveWeight, sportSettings] = await Promise.all([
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
    }),
    prisma.sportSettings.findMany({ where: { userId }, select: FUELING_SPORT_SETTINGS_SELECT })
  ])

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  if (workout.completionStatus === 'SKIPPED' || hasNoDuration(workout)) {
    return { workoutId, fuelingPlan: null }
  }

  const profile = metabolicService.buildFuelingProfile(
    settings,
    effectiveWeight.value || 75,
    user.ftp || 0,
    sportSettings
  )
  // The strategy of the session itself, also when its day no longer counts it
  const [context] = metabolicService.resolveDayWorkoutContexts(
    [],
    [{ ...workout, completionStatus: 'PENDING' }],
    timezone
  )

  const fuelingPlan = calculateFuelingStrategy(profile, context)

  // The same targets as on the nutrition page, which depend on the other sessions of the day. A
  // session that its day no longer counts, such as a missed one, has only its own windows.
  const { plan } = await metabolicService.calculateFuelingPlanForDate(userId, workout.date, {
    persist: false
  })
  const dayPlan = plan as unknown as typeof fuelingPlan | null
  const windows = dayPlan?.windows?.filter(
    (window) =>
      window.plannedWorkoutId === workoutId || window.plannedWorkoutIds?.includes(workoutId)
  )

  return {
    workoutId,
    fuelingPlan: windows?.length
      ? {
          ...dayPlan,
          windows,
          // The notes of the same windows: a shared meal follows another session's strategy
          notes: [...new Set(windows.flatMap((window) => window.notes ?? []))]
        }
      : { ...fuelingPlan, dailyTotals: dayPlan?.dailyTotals ?? fuelingPlan.dailyTotals }
  }
})
