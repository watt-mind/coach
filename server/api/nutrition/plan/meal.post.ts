import { z } from 'zod'
import { requireAuth } from '../../../utils/auth-guard'
import { planMealSchema } from '../../../utils/nutrition/plan-meal-schema'
import { nutritionPlanService } from '../../../utils/services/nutritionPlanService'

const windowAssignmentSchema = z
  .object({
    windowType: z.string().min(1),
    windowKey: z.string().optional(),
    slotName: z.string().optional(),
    label: z.string().optional(),
    targetCarbs: z.number().min(0).optional(),
    targetProtein: z.number().min(0).optional(),
    targetKcal: z.number().min(0).optional(),
    plannedWorkoutIds: z.array(z.string()).optional()
  })
  .passthrough()

const lockMealSchema = z.object({
  date: z.string().min(8),
  windowType: z.string().min(1),
  meal: planMealSchema,
  slotName: z.string().optional(),
  windowKey: z.string().optional(),
  windowAssignments: z.array(windowAssignmentSchema).optional(),
  /** The sessions of the window the athlete saw. Its key can pass to another session. */
  plannedWorkoutIds: z.array(z.string()).optional(),
  /** The saved meals the athlete saw there, empty for none. Others are not written over. */
  seenMeals: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().nullish(),
        status: z.string().nullish(),
        savedAt: z.string().nullish()
      })
    )
    .optional()
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['nutrition:write'])

  const userId = authUser.id
  const rawBody = await readBody(event)

  const parsed = lockMealSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: 'Invalid lock meal payload',
      data: parsed.error.issues
    })
  }
  const body = parsed.data

  console.log('[nutrition/plan/meal.post] request', {
    userId,
    date: body.date,
    windowType: body.windowType,
    slotName: body.slotName,
    windowAssignmentsCount: Array.isArray(body.windowAssignments)
      ? body.windowAssignments.length
      : 0
  })

  try {
    const result = await nutritionPlanService.lockMeal(
      userId,
      body.date,
      body.windowType,
      body.meal,
      body.slotName,
      {
        windowKey: body.windowKey,
        windowAssignments: body.windowAssignments,
        plannedWorkoutIds: body.plannedWorkoutIds,
        seenMeals: body.seenMeals
      }
    )
    console.log('[nutrition/plan/meal.post] locked', {
      id: result.id,
      planId: result.planId,
      date: result.date,
      windowType: result.windowType,
      status: result.status
    })

    return {
      success: true,
      planMeal: result
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('[nutrition/plan/meal.post] failed', {
      userId,
      date: body.date,
      windowType: body.windowType,
      slotName: body.slotName,
      error: error?.message || error
    })
    throw createError({
      statusCode: 500,
      message: error?.message || 'Failed to lock meal to plan'
    })
  }
})
