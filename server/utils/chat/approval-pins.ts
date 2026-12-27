import { activityRecommendationRepository } from '../repositories/activityRecommendationRepository'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { plannedWorkoutRepository } from '../repositories/plannedWorkoutRepository'
import { recommendationRepository } from '../repositories/recommendationRepository'
import { nutritionPlanService } from '../services/nutritionPlanService'
import { isOrdinarySnack } from '../ai-tools/nutrition'
import { findWorkoutsToReschedule } from '../ai-tools/planning'
import { parseCalendarDate } from '../date'
import { formatErrorForLog } from '../errorFormatter'
import { normalizeFluidFields } from '../nutrition/totals'
import { hashToolArgs } from './turns'

type ReadTarget = (userId: string, args: any) => Promise<unknown>

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

/** What identifies a logged item. A sync can rewrite its other fields without a change of the food. */
const describeItem = (item: any) =>
  [
    item?.id,
    item?.name || item?.product_name,
    item?.amount,
    item?.quantity,
    item?.calories,
    normalizeFluidFields(item || {}).hydrationContributionMl,
    item?.logged_at
  ].map((value) => value ?? null)

const readDay = async (userId: string, date: unknown): Promise<any> => {
  const day = parseCalendarDate(String(date))
  return day && (await nutritionRepository.getByDate(userId, day))
}

const readDrinks = (day: any) =>
  MEALS.flatMap((meal) => (day?.[meal] as any[]) || []).filter(
    (item) => item?.entryType === 'HYDRATION'
  )

const readRecommendation = async (userId: string, id: string, source: string) => {
  if (source === 'profile') {
    return (await recommendationRepository.findById(id, userId))?.generatedAt.toISOString()
  }
  const rec = await activityRecommendationRepository.findById(id, userId)
  return rec && [rec.recommendation, rec.analysisJson, rec.plannedWorkoutId, rec.status]
}

/**
 * What the arguments of an action point at, for actions that find it only when they run. Undefined
 * when the arguments name the target themselves. Everything returned here must be unchanged when
 * the athlete approves.
 */
const TARGET_READERS: Record<string, ReadTarget> = {
  accept_recommendation: (userId, { recommendation_id, source = 'activity' }) =>
    readRecommendation(userId, recommendation_id, source),

  dismiss_recommendation: (userId, { recommendation_id, source = 'profile' }) =>
    readRecommendation(userId, recommendation_id, source),

  reschedule_planned_workout: async (userId, args) => {
    const current = !args.workout_id && parseCalendarDate(String(args.current_date))
    if (!current) return undefined
    return (await findWorkoutsToReschedule(userId, current, args)).map(({ id }) => id).sort()
  },

  update_training_week: async (userId, { week_id, workout_id }) => {
    if (week_id || !workout_id) return undefined
    const workout: any = await plannedWorkoutRepository.getById(workout_id, userId, {
      select: { trainingWeekId: true }
    })
    return workout?.trainingWeekId ?? null
  },

  lock_meal_to_plan: async (userId, { date, window_type }) => {
    const day = parseCalendarDate(String(date))
    if (!day) return undefined
    const [type, slot] = String(window_type).split(':')
    const plan = await nutritionPlanService.findPlanForDate(userId, day)
    return (plan?.meals || [])
      .filter((meal: any) => {
        // Numbers such as PRE_WORKOUT#2 are counted anew when sessions change.
        const [mealType, mealSlot] = String(meal.windowType).split(':')
        return (
          mealType!.split('#')[0] === type!.split('#')[0] &&
          (!slot || !mealSlot || mealSlot === slot)
        )
      })
      .map((meal: any) => [meal.id, meal.mealJson?.title ?? null, meal.status])
      .sort()
  },

  delete_nutrition_item: async (userId, { date, meal_type, item_id, item_name }) => {
    if (item_id) return undefined
    const items = ((await readDay(userId, date))?.[meal_type] as any[]) || []
    const name = item_name?.toLowerCase()
    return items
      .filter((item) =>
        name
          ? String(item?.name || item?.product_name || '').toLowerCase() === name
          : meal_type !== 'snacks' || isOrdinarySnack(item)
      )
      .map(describeItem)
  },

  delete_hydration: async (userId, { date, item_id, volume_ml }) => {
    if (item_id) return undefined
    const day = await readDay(userId, date)
    const drinks = readDrinks(day).filter(
      (item) =>
        !volume_ml ||
        Math.abs((normalizeFluidFields(item).hydrationContributionMl || 0) - volume_ml) < 1
    )
    // Without entries, clearing the day sets its total to zero.
    return drinks.length > 0 || volume_ml ? drinks.map(describeItem) : (day?.waterMl ?? null)
  },

  // SET removes the plain drinks of the day.
  log_hydration_intake: async (userId, { date, mode }) =>
    mode === 'SET' ? readDrinks(await readDay(userId, date)).map(describeItem) : undefined
}

async function readTargetHash(userId: string, toolName: string, args: any) {
  const target = await TARGET_READERS[toolName]?.(userId, args)
  return target === undefined ? undefined : hashToolArgs(target)
}

/** Stores with each prepared action what it would change now, so that approval covers only that. */
export async function pinApprovalTargets<T extends { toolName: string; args: any }>(
  userId: string,
  approvals: T[]
): Promise<Array<T & { targetHash?: string }>> {
  return Promise.all(
    approvals.map(async (approval) => {
      try {
        const targetHash = await readTargetHash(userId, approval.toolName, approval.args)
        return targetHash ? { ...approval, targetHash } : approval
      } catch (error) {
        console.error('[ChatTurn] Reading what an approval applies to failed:', {
          toolName: approval.toolName,
          error: formatErrorForLog(error)
        })
        return approval
      }
    })
  )
}

/**
 * Refuses an approved action when what it applies to is no longer what the athlete was shown.
 * Approvals that were prepared without a stored target run as before.
 */
export async function refuseChangedTarget(
  userId: string,
  approval: { toolName: string; args: any; targetHash?: string }
) {
  const { toolName, args, targetHash } = approval
  if (!targetHash || targetHash === (await readTargetHash(userId, toolName, args))) return null
  return {
    success: false,
    error:
      'The data this applies to was changed after it was prepared. Nothing was saved. Check the current data and ask for the change again.'
  }
}
