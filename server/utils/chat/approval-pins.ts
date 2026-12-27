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
import { isUntouchedGeneratedMeal } from '../../../shared/window-keys'
import { prisma } from '../db'
import { getToolResultError } from './tool-execution'
import { hashToolArgs, type ChatToolRefusal } from './turns'

type ReadTarget = (userId: string, args: any) => Promise<unknown>

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

/**
 * What identifies logged items, in any order. A sync can rewrite the other fields and the order
 * without a change of the food, and works out some calories anew, with another rounding error.
 */
const describeItems = (items: any[]) =>
  items.map((item) => JSON.stringify(describeItem(item))).sort()

const describeItem = (item: any) =>
  [
    item?.id,
    item?.name || item?.product_name,
    item?.amount,
    item?.quantity,
    Math.round(Number(item?.calories) || 0),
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
  }
}

/** The record that holds the target of an action, for tools that can check it as they write. */
const RECORD_READERS: Record<string, ReadTarget> = {
  lock_meal_to_plan: async (userId, { date }) => {
    const day = parseCalendarDate(String(date))
    return day && (await nutritionPlanService.findPlanForDate(userId, day))
  },
  delete_nutrition_item: (userId, { date }) => readDay(userId, date),
  delete_hydration: (userId, { date }) => readDay(userId, date),
  log_hydration_intake: (userId, { date }) => readDay(userId, date)
}

/** The target within such a record, undefined like in TARGET_READERS. */
const TARGETS_IN_RECORD: Record<string, (args: any, record: any) => unknown> = {
  lock_meal_to_plan: ({ date, window_type }, plan) => {
    if (!parseCalendarDate(String(date))) return undefined
    const [type, slot] = String(window_type).split(':')
    return (plan?.meals || [])
      .filter((meal: any) => {
        // The draft swaps its own picks whenever the targets change. The athlete chose none of them.
        if (isUntouchedGeneratedMeal(meal)) return false
        // Numbers such as PRE_WORKOUT#2 are counted anew when sessions change.
        const [mealType, mealSlot] = String(meal.windowType).split(':')
        return (
          mealType!.split('#')[0] === type!.split('#')[0] &&
          (!slot || !mealSlot || mealSlot === slot)
        )
      })
      .map((meal: any) => {
        const { title = null, savedAt } = meal.mealJson ?? {}
        // Another portion can have the same title. Older meals have no `savedAt`.
        return [meal.id, title, meal.status, ...(savedAt ? [savedAt] : [])]
      })
      .sort()
  },

  delete_nutrition_item: ({ meal_type, item_id, item_name }, day) => {
    if (item_id) return undefined
    const items = (day?.[meal_type] as any[]) || []
    const name = item_name?.toLowerCase()
    return describeItems(
      items.filter((item) =>
        name
          ? String(item?.name || item?.product_name || '').toLowerCase() === name
          : meal_type !== 'snacks' || isOrdinarySnack(item)
      )
    )
  },

  delete_hydration: ({ item_id, volume_ml }, day) => {
    if (item_id) return undefined
    const drinks = readDrinks(day).filter(
      (item) =>
        !volume_ml ||
        Math.abs((normalizeFluidFields(item).hydrationContributionMl || 0) - volume_ml) < 1
    )
    // Without entries, clearing the day sets its total to zero.
    return drinks.length > 0 || volume_ml ? describeItems(drinks) : (day?.waterMl ?? null)
  },

  // SET removes the plain drinks of the day.
  log_hydration_intake: ({ mode }, day) =>
    mode === 'SET' ? describeItems(readDrinks(day)) : undefined
}

const hashTarget = (target: unknown) => (target === undefined ? undefined : hashToolArgs(target))

async function readTargetHash(userId: string, toolName: string, args: any) {
  const targetIn = TARGETS_IN_RECORD[toolName]
  if (!targetIn) return hashTarget(await TARGET_READERS[toolName]?.(userId, args))
  // The arguments alone tell whether they name the target.
  if (targetIn(args, null) === undefined) return undefined
  return hashTarget(targetIn(args, await RECORD_READERS[toolName]!(userId, args)))
}

type PreparedTarget = {
  targetHash?: string
  /** What the action applies to could not be read, so nothing tells whether it has changed. */
  isTargetUnknown?: boolean
  /** The sessions of the window that a meal was prepared for. Its key can pass to another one. */
  plannedWorkoutIds?: string[]
}

async function readPreparedTarget(
  userId: string,
  toolName: string,
  args: any
): Promise<PreparedTarget> {
  const targetHash = await readTargetHash(userId, toolName, args)
  const day =
    toolName === 'lock_meal_to_plan' &&
    !args.planned_workout_ids?.length &&
    parseCalendarDate(String(args.date))
  const plannedWorkoutIds = day
    ? await nutritionPlanService.workoutIdsOfWindow(userId, day, String(args.window_type))
    : []
  return {
    ...(targetHash && { targetHash }),
    ...(plannedWorkoutIds.length > 0 && { plannedWorkoutIds })
  }
}

/** Stores with each prepared action what it would change now, so that approval covers only that. */
export async function pinApprovalTargets<T extends { toolName: string; args: any }>(
  userId: string,
  approvals: T[]
): Promise<Array<T & PreparedTarget>> {
  return Promise.all(
    approvals.map(async (approval) => {
      const read = () => readPreparedTarget(userId, approval.toolName, approval.args)
      try {
        return { ...approval, ...(await read().catch(read)) }
      } catch (error) {
        console.error('[ChatTurn] Reading what an approval applies to failed:', {
          toolName: approval.toolName,
          error: formatErrorForLog(error)
        })
        return { ...approval, isTargetUnknown: true }
      }
    })
  )
}

const refuseChanged = (): ChatToolRefusal => ({
  success: false,
  error:
    'The data this applies to was changed after it was prepared. Nothing was saved. Check the current data and ask for the change again.'
})

const refuseUnchecked = (): ChatToolRefusal => ({
  success: false,
  error:
    'The current data could not be read when this was prepared, so it cannot be checked now. Nothing was saved. Ask for the change again.'
})

/**
 * Refuses an approved action when what it applies to is no longer what the athlete was shown.
 * Approvals that an older version prepared without a stored target run as before.
 */
export async function refuseChangedTarget(
  userId: string,
  approval: { toolName: string; args: any } & PreparedTarget
) {
  const { toolName, args, targetHash, isTargetUnknown } = approval
  if (isTargetUnknown) return refuseUnchecked()
  if (!targetHash || targetHash === (await readTargetHash(userId, toolName, args))) return null
  return refuseChanged()
}

/** `refuseChangedTarget` for the record as a tool has read it for its write. */
export function refuseChangedRecord(
  approval: { toolName: string; args: any; targetHash?: string },
  record: unknown
) {
  const { toolName, args, targetHash } = approval
  const readTarget = TARGETS_IN_RECORD[toolName]
  if (!targetHash || !readTarget || targetHash === hashTarget(readTarget(args, record))) return null
  return refuseChanged()
}

/**
 * Runs an approved action. The actions of one answer were shown to the athlete together, so the
 * others that applied until now also apply to what this one leaves behind.
 */
export async function runBesideOtherApprovals<T>(
  userId: string,
  message: { id: string; approvals: any[] } | null,
  approvalId: string,
  run: () => Promise<T>
): Promise<T> {
  const others = (message?.approvals || []).filter(
    (approval) => approval?.targetHash && approval.toolCallId !== approvalId
  )
  if (!message || others.length === 0) return await run()

  const refusals = await Promise.all(
    others.map((approval) => refuseChangedTarget(userId, approval).catch(() => true))
  )
  const unchanged = others.filter((_, index) => !refusals[index])
  const result = await run()
  if (unchanged.length === 0 || getToolResultError(result)) return result

  try {
    const pinned = await Promise.all(
      unchanged.map(async (approval) => ({
        ...approval,
        targetHash: await readTargetHash(userId, approval.toolName, approval.args)
      }))
    )
    if (pinned.every(({ targetHash }, index) => targetHash === unchanged[index].targetHash)) {
      return result
    }
    const stored = await prisma.chatMessage.findUnique({
      where: { id: message.id },
      select: { metadata: true }
    })
    const metadata = (stored?.metadata || {}) as Record<string, any>
    if (!Array.isArray(metadata.pendingApprovals)) return result
    await prisma.chatMessage.update({
      where: { id: message.id },
      data: {
        metadata: {
          ...metadata,
          pendingApprovals: metadata.pendingApprovals.map(
            (approval: any) =>
              pinned.find(({ toolCallId }) => toolCallId === approval?.toolCallId) ?? approval
          )
        }
      }
    })
  } catch (error) {
    // The change is saved. The other actions are refused then and can be asked for again.
    console.error('[ChatTurn] Updating what the other approvals apply to failed:', {
      messageId: message.id,
      error: formatErrorForLog(error)
    })
  }
  return result
}
