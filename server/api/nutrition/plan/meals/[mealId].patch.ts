import { z } from 'zod'
import { requireAuth } from '../../../../utils/auth-guard'
import { planMealSchema } from '../../../../utils/nutrition/plan-meal-schema'
import { nutritionPlanService } from '../../../../utils/services/nutritionPlanService'

const planMealActionSchema = z.object({
  action: z.enum(['complete', 'skip', 'unlock', 'replace']),
  meal: planMealSchema.optional(),
  /** The meal the athlete saw. When another one took its place, nothing is changed. */
  mealTitle: z.string().optional(),
  /** Its status then. A meal completed since is not replaced, skipped or removed. */
  mealStatus: z.string().optional(),
  /** Its `savedAt`, null when it had none. It tells another portion under the same title apart. */
  mealSavedAt: z.string().nullish()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const mealId = getRouterParam(event, 'mealId')

  if (!mealId) {
    throw createError({ statusCode: 400, message: 'Meal ID is required' })
  }

  const body = await readBody(event)
  const parsed = planMealActionSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: 'Invalid plan meal action payload',
      data: parsed.error.issues
    })
  }

  try {
    const result = await nutritionPlanService.updatePlanMealStatus(
      user.id,
      mealId,
      parsed.data.action,
      {
        meal: parsed.data.meal,
        mealTitle: parsed.data.mealTitle,
        mealStatus: parsed.data.mealStatus,
        mealSavedAt: parsed.data.mealSavedAt
      }
    )

    return {
      success: true,
      result
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    throw createError({
      statusCode: 400,
      message: error?.message || 'Failed to update planned meal'
    })
  }
})
