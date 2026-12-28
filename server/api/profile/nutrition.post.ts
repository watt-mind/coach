import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { nutritionSettingsRepository } from '../../utils/repositories/nutritionSettingsRepository'
import { metabolicService } from '../../utils/services/metabolicService'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { isNutritionTrackingEnabled } from '../../utils/nutrition/feature'
import {
  validateFuelStates,
  validateMealPattern,
  type SettingsIssue
} from '../../utils/nutrition/settings-validation'
import { DEFAULT_NUTRITION_SETTINGS } from '../../utils/nutrition/default-settings'
import { upcomingFuelingDays } from '../../utils/nutrition/refresh-stored-fueling'
import { prisma } from '../../utils/db'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Update nutrition settings',
    description:
      'Upserts nutrition calibration settings. When tracking is on, recalculates fueling plans for today and the next 13 days. With `recalculateOnly: true` the stored settings stay as they are.',
    security: [{ bearerAuth: [] }],
    responses: {
      200: { description: 'Updated nutrition settings' },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' }
    }
  }
})

const updateSchema = z.object({
  nutritionTrackingEnabled: z.boolean().optional(),
  bmr: z.number().min(500).max(5000).optional(),
  activityLevel: z
    .enum([
      'SEDENTARY',
      'LIGHTLY_ACTIVE',
      'ACTIVE',
      'MODERATELY_ACTIVE',
      'VERY_ACTIVE',
      'EXTRA_ACTIVE'
    ])
    .optional(),
  baseCaloriesMode: z.enum(['AUTO', 'MANUAL_NON_EXERCISE']).optional(),
  nonExerciseBaseCalories: z.number().min(800).max(6000).optional().nullable(),
  currentCarbMax: z.number().min(0).max(150).optional(),
  ultimateCarbGoal: z.number().min(0).max(150).optional(),
  baseProteinPerKg: z.number().min(0.5).max(3.0).optional(),
  baseFatPerKg: z.number().min(0.2).max(2.5).optional(),
  sweatRate: z.number().min(0).max(5).optional(),
  sodiumTarget: z.number().min(0).max(2000).optional(),
  quickAddVolumes: z.array(z.number().int().min(50).max(2000)).length(3).optional(),
  preWorkoutWindow: z.number().min(0).max(240).optional(),
  postWorkoutWindow: z.number().min(0).max(240).optional(),
  carbsPerHourLow: z.number().min(0).max(120).optional(),
  carbsPerHourMedium: z.number().min(0).max(120).optional(),
  carbsPerHourHigh: z.number().min(0).max(150).optional(),
  carbScalingFactor: z.number().min(0.5).max(2.0).optional(),
  fuelingSensitivity: z.number().min(0.5).max(1.5).optional(),
  fuelState1Trigger: z.number().min(0).max(1.0).optional(),
  fuelState1Min: z.number().min(0).max(20).optional(),
  fuelState1Max: z.number().min(0).max(20).optional(),
  fuelState2Trigger: z.number().min(0).max(1.0).optional(),
  fuelState2Min: z.number().min(0).max(20).optional(),
  fuelState2Max: z.number().min(0).max(20).optional(),
  fuelState3Min: z.number().min(0).max(25).optional(),
  fuelState3Max: z.number().min(0).max(25).optional(),
  metabolicFloor: z.number().min(0.1).max(0.95).optional(),
  enabledSupplements: z.array(z.string()).optional(),
  goalProfile: z.enum(['LOSE', 'MAINTAIN', 'GAIN']).optional(),
  targetAdjustmentPercent: z.number().min(-50).max(50).optional(),
  mealPattern: z.array(z.object({ name: z.string(), time: z.string() })).optional(),
  dietaryProfile: z.array(z.string()).optional(),
  foodAllergies: z.array(z.string()).optional(),
  foodIntolerances: z.array(z.string()).optional(),
  lifestyleExclusions: z.array(z.string()).optional()
})

/**
 * `message` is what the settings form shows the athlete - it reads `err.data.message` - so the
 * first issue has to be readable prose, not just a machine-shaped path.
 */
function invalidInput(issues: Array<{ path: PropertyKey[]; message: string }>) {
  return createError({
    statusCode: 400,
    statusMessage: 'Invalid input',
    message: issues[0]?.message || 'Invalid input',
    data: issues
  })
}

/** Refreshes the fueling plans from today on. Returns whether that failed. */
async function recalculatePlans(userId: string, nutritionTrackingEnabled?: boolean) {
  try {
    const shouldRunNutrition =
      nutritionTrackingEnabled !== undefined
        ? nutritionTrackingEnabled
        : await isNutritionTrackingEnabled(userId)
    if (shouldRunNutrition) {
      const timezone = await getUserTimezone(userId)
      const today = getUserLocalDate(timezone)

      // Refresh today's plan plus upcoming days in a single batched pass.
      // calculateFuelingPlansForRange already skips records with manual lock enabled.
      const targetDays = upcomingFuelingDays(today)
      if (targetDays.length > 0) {
        await metabolicService.calculateFuelingPlansForRange(
          userId,
          targetDays[0]!,
          targetDays[targetDays.length - 1]!,
          { persist: true }
        )
      }
    }
  } catch (err) {
    console.error('[NutritionSettings] Failed to trigger plan regeneration:', err)
    return true
  }
  return false
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id

  const body = await readBody(event)
  if (body?.recalculateOnly === true) {
    const recalculationFailed = await recalculatePlans(userId)
    return {
      settings: await nutritionSettingsRepository.getByUserId(userId),
      ...(recalculationFailed && { recalculationFailed })
    }
  }

  const result = updateSchema.safeParse(body)

  if (!result.success) {
    throw invalidInput(result.error.issues)
  }

  const { data } = result
  // Locked, because a partial update is checked against what is stored: a parallel one would
  // pass against the same old values, and the two together can contradict each other.
  const { nutritionTrackingEnabled } = data
  const settings = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)

    // Relational checks. These settings only make sense as a set - a fuel-state trigger is legal on
    // its own and nonsensical against its neighbour - so they are validated after the shape check,
    // and against the *effective* settings: this endpoint accepts partial updates, so a request can
    // invert a pair by moving only one half of it.
    const stored = await nutritionSettingsRepository.getByUserId(userId, tx)
    const changesBaseCalories =
      data.baseCaloriesMode !== undefined || data.nonExerciseBaseCalories !== undefined
    const baseCalories =
      data.nonExerciseBaseCalories === undefined
        ? stored?.nonExerciseBaseCalories
        : data.nonExerciseBaseCalories
    if (
      changesBaseCalories &&
      (data.baseCaloriesMode ?? stored?.baseCaloriesMode) === 'MANUAL_NON_EXERCISE' &&
      (baseCalories === null || baseCalories === undefined)
    ) {
      throw invalidInput([
        {
          path: ['nonExerciseBaseCalories'],
          message:
            'nonExerciseBaseCalories is required when baseCaloriesMode is MANUAL_NON_EXERCISE'
        }
      ])
    }

    // Clients that send every setting back must not be refused for a list that was stored empty.
    const sentMeals = result.data.mealPattern
    const mealsStayEmpty =
      sentMeals?.length === 0 &&
      Array.isArray(stored?.mealPattern) &&
      stored.mealPattern.length === 0
    // A new record gets the defaults for what the request leaves out
    const current = stored ?? DEFAULT_NUTRITION_SETTINGS
    const relationalIssues: SettingsIssue[] = [
      ...(sentMeals && !mealsStayEmpty ? validateMealPattern(sentMeals) : []),
      // Zero would be read as not set. A stored one must not keep a client from saving the rest.
      ...(data.sweatRate === 0 && stored?.sweatRate !== 0
        ? [{ path: ['sweatRate'], message: 'Sweat rate must be above 0 L/h.' }]
        : []),
      ...validateFuelStates({
        fuelState1Trigger: result.data.fuelState1Trigger ?? current?.fuelState1Trigger,
        fuelState2Trigger: result.data.fuelState2Trigger ?? current?.fuelState2Trigger,
        fuelState1Min: result.data.fuelState1Min ?? current?.fuelState1Min,
        fuelState1Max: result.data.fuelState1Max ?? current?.fuelState1Max,
        fuelState2Min: result.data.fuelState2Min ?? current?.fuelState2Min,
        fuelState2Max: result.data.fuelState2Max ?? current?.fuelState2Max,
        fuelState3Min: result.data.fuelState3Min ?? current?.fuelState3Min,
        fuelState3Max: result.data.fuelState3Max ?? current?.fuelState3Max
      })
    ]

    if (relationalIssues.length > 0) {
      throw invalidInput(relationalIssues)
    }

    const {
      bmr,
      activityLevel,
      baseCaloriesMode,
      nonExerciseBaseCalories,
      currentCarbMax,
      ultimateCarbGoal,
      baseProteinPerKg,
      baseFatPerKg,
      sweatRate,
      sodiumTarget,
      quickAddVolumes,
      preWorkoutWindow,
      postWorkoutWindow,
      carbsPerHourLow,
      carbsPerHourMedium,
      carbsPerHourHigh,
      carbScalingFactor,
      fuelingSensitivity,
      fuelState1Trigger,
      fuelState1Min,
      fuelState1Max,
      fuelState2Trigger,
      fuelState2Min,
      fuelState2Max,
      fuelState3Min,
      fuelState3Max,
      metabolicFloor,
      enabledSupplements,
      goalProfile,
      targetAdjustmentPercent,
      mealPattern,
      dietaryProfile,
      foodAllergies,
      foodIntolerances,
      lifestyleExclusions
    } = result.data

    // Update user model for global tracking preference
    if (nutritionTrackingEnabled !== undefined) {
      await tx.user.update({
        where: { id: userId },
        data: { nutritionTrackingEnabled }
      })
    }

    return nutritionSettingsRepository.upsert(
      userId,
      {
        bmr,
        activityLevel,
        baseCaloriesMode,
        nonExerciseBaseCalories,
        currentCarbMax,
        ultimateCarbGoal,
        baseProteinPerKg,
        baseFatPerKg,
        sweatRate,
        sodiumTarget,
        quickAddVolumes,
        preWorkoutWindow,
        postWorkoutWindow,
        carbsPerHourLow,
        carbsPerHourMedium,
        carbsPerHourHigh,
        carbScalingFactor,
        fuelingSensitivity,
        fuelState1Trigger,
        fuelState1Min,
        fuelState1Max,
        fuelState2Trigger,
        fuelState2Min,
        fuelState2Max,
        fuelState3Min,
        fuelState3Max,
        metabolicFloor,
        enabledSupplements,
        goalProfile,
        targetAdjustmentPercent,
        mealPattern,
        dietaryProfile,
        foodAllergies,
        foodIntolerances,
        lifestyleExclusions
      },
      tx
    )
  }, USER_LOCK_TRANSACTION)

  const recalculationFailed = await recalculatePlans(userId, nutritionTrackingEnabled)

  return {
    settings,
    ...(recalculationFailed && { recalculationFailed })
  }
})
