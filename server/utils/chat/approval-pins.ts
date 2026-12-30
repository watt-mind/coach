import { activityRecommendationRepository } from '../repositories/activityRecommendationRepository'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { plannedWorkoutRepository } from '../repositories/plannedWorkoutRepository'
import { recommendationRepository } from '../repositories/recommendationRepository'
import { nutritionPlanService, windowOfSessions } from '../services/nutritionPlanService'
import { isOrdinarySnack } from '../ai-tools/nutrition'
import { findWorkoutsToReschedule } from '../ai-tools/planning'
import { describeReplacedWellness, readWellnessDay } from '../ai-tools/wellness'
import { formatDateUTC, parseCalendarDate } from '../date'
import { describeTrainingWeek, TRAINING_WEEK_IDENTITY } from '../plans/week-identity'
import { formatErrorForLog } from '../errorFormatter'
import { loadEventWithDeadlines } from '../goal-deadlines'
import { normalizeTagList } from '../workout-tags'
import { noteText } from '../../../shared/analysis-status'
import { workoutRepository } from '../repositories/workoutRepository'
import {
  fluidsInFood,
  isDrinkEntry,
  normalizeFluidFields,
  waterBeyondItems
} from '../nutrition/totals'
import {
  isUntouchedGeneratedMeal,
  mealOfWindow,
  windowWorkoutIds
} from '../../../shared/window-keys'
import { prisma } from '../db'
import { COMPLETION_FIELDS, isCompletedPlannedWorkout } from '../published-event-removal'
import { getToolResultError } from './tool-execution'
import { hashToolArgs, type ChatToolRefusal } from './turns'

type ReadTarget = (userId: string, args: any) => Promise<unknown>
/** The sessions that a meal is for, when only the approval names them, not its arguments. */
type SessionIds = string[] | undefined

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

/** Of a logged item, the fields that a new portion or another food changes along. */
const PORTION_FIELDS = [
  'amount',
  'quantity',
  'unit',
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'water_ml'
]

/** What the patched fields hold now, with numbers rounded as a sync may work them out anew. */
const describePatchedValues = (updates: any[], items: any[]) =>
  updates
    .flatMap(({ item_id, replaced, logged_at, ...fields }: any) => {
      const named = Object.keys(fields).filter((field) => fields[field] !== undefined)
      const isPortion = replaced || named.some((field) => ['amount', 'quantity'].includes(field))
      const targeted = [...new Set([...named, ...(isPortion ? PORTION_FIELDS : [])])].sort()
      return items
        .filter((item) => item && item.id === item_id)
        .map((item) =>
          JSON.stringify([
            item_id,
            ...targeted.map((field) => {
              const value = field === 'name' ? (item.name ?? item.product_name) : item[field]
              return [field, typeof value === 'number' ? Math.round(value) : (value ?? null)]
            })
          ])
        )
    })
    .sort()

const readDay = async (userId: string, date: unknown): Promise<any> => {
  const day = parseCalendarDate(String(date))
  return day && (await nutritionRepository.getByDate(userId, day))
}

const readDrinks = (day: any) =>
  MEALS.flatMap((meal) => (day?.[meal] as any[]) || []).filter(isDrinkEntry)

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
  }
}

const sessionsOfMeal = (args: any, sessionIds: SessionIds) =>
  windowWorkoutIds({
    plannedWorkoutIds: args.planned_workout_ids?.length ? args.planned_workout_ids : sessionIds
  })

const readTrainingWeek: ReadTarget = async (userId, { week_id, workout_id }) => {
  const workout: any =
    !week_id &&
    (await plannedWorkoutRepository.getById(workout_id, userId, {
      select: { trainingWeekId: true }
    }))
  const id = week_id || workout?.trainingWeekId
  if (!id) return null
  return prisma.trainingWeek.findFirst({
    where: { id, block: { plan: { userId } } },
    select: TRAINING_WEEK_IDENTITY
  })
}

const readPlannedWorkout: ReadTarget = (userId, { workout_id }) =>
  plannedWorkoutRepository.getById(workout_id, userId, {
    select: { date: true, startTime: true, title: true, type: true, ...COMPLETION_FIELDS }
  })

/**
 * What the athlete knows a session by. Steps, duration and load are left out: a generation can still
 * be writing them while the approval waits. Null for a workout that is gone or not planned.
 */
const describePlannedWorkout = (_args: any, workout: any) =>
  workout && [...describeUncompletedWorkout(workout), Boolean(isCompletedPlannedWorkout(workout))]

const readPlannedOrCompletedWorkout: ReadTarget = async (userId, args) =>
  (await readPlannedWorkout(userId, args)) ??
  (await workoutRepository.getById(args.workout_id, userId, {
    select: { date: true, isDuplicate: true, duplicateOf: true, plannedWorkoutId: true }
  }))

/**
 * Deleting a hidden copy keeps the activity. Deleting the recording it stands for does not, and opens
 * the session that it is linked to again.
 */
const describeDeletedWorkout = (args: any, workout: any) =>
  workout && 'isDuplicate' in workout
    ? [
        workout.date.toISOString(),
        workout.isDuplicate,
        workout.duplicateOf ?? null,
        workout.plannedWorkoutId ?? null
      ]
    : describePlannedWorkout(args, workout)

/** A note goes to the finished activity, or to the description of a planned session. */
const readNoted: ReadTarget = async (userId, { workout_id }) =>
  (await workoutRepository.getById(workout_id, userId, { select: { notes: true } })) ??
  (await plannedWorkoutRepository.getById(workout_id, userId, { select: { description: true } }))

const describeReplacedNote = ({ mode }: any, record: any) =>
  mode === 'REPLACE'
    ? record && { note: noteText('notes' in record ? record.notes : record.description) }
    : undefined

const describeReplacedTags = ({ set_local_tags, clear_local }: any, workout: any) =>
  clear_local || set_local_tags ? workout && normalizeTagList(workout.tags, 'local') : undefined

/** Both sides, as `linkWorkoutForUser` and `unlinkWorkoutForUser` read them for their change. */
const readWorkoutLink: ReadTarget = async (userId, { workout_id, planned_workout_id }) => {
  const [workout, plannedWorkout] = await Promise.all([
    workoutRepository.getById(workout_id, userId, {
      select: { date: true, isDuplicate: true, duplicateOf: true, plannedWorkoutId: true }
    }),
    planned_workout_id
      ? plannedWorkoutRepository.getById(planned_workout_id, userId, {
          select: { date: true, startTime: true, title: true, type: true, completed: true }
        })
      : null
  ])
  return workout && { workout, plannedWorkout }
}

const describeWorkoutLink = (_args: any, link: any) =>
  link && [
    link.workout.date.toISOString(),
    link.workout.isDuplicate,
    link.workout.duplicateOf ?? null,
    link.workout.plannedWorkoutId ?? null,
    link.plannedWorkout && [
      ...describeUncompletedWorkout(link.plannedWorkout),
      Boolean(link.plannedWorkout.completed)
    ]
  ]

/** The fields that the athlete knows an event or a goal by. Publishing changes others. */
const EVENT_FIELDS = {
  title: true,
  description: true,
  date: true,
  endDate: true,
  startTime: true,
  type: true,
  subType: true,
  priority: true,
  distance: true,
  elevation: true,
  expectedDuration: true,
  terrain: true,
  location: true
} as const

const GOAL_FIELDS = {
  title: true,
  description: true,
  type: true,
  metric: true,
  targetValue: true,
  targetDate: true,
  priority: true,
  status: true
} as const

const readEvent: ReadTarget = (userId, { event_id }) =>
  loadEventWithDeadlines(prisma, userId, event_id)

const readGoal: ReadTarget = (userId, { goal_id }) =>
  prisma.goal.findFirst({ where: { id: goal_id, userId }, select: GOAL_FIELDS })

const describeFields = (fields: object) => (_args: any, record: any) =>
  record &&
  Object.keys(fields).map((field) => {
    const value = record[field]
    return value instanceof Date ? value.toISOString() : (value ?? null)
  })

/** A new date also moves the deadlines that follow the event. */
const describeChangedEvent = (args: any, event: any) => {
  // A published event comes back from Intervals.icu with an empty text and midnight for no time
  const shown = event && {
    ...event,
    description: event.description || null,
    startTime: event.startTime === '00:00' ? null : event.startTime || null
  }
  const fields = describeFields(EVENT_FIELDS)(args, shown)
  const isMoved = args.date || args.end_date || args.end_date === null
  return isMoved && event?.deadlines?.length ? [...fields, event.deadlines] : fields
}

const describeUncompletedWorkout = (workout: any) => [
  formatDateUTC(workout.date),
  workout.startTime || null,
  workout.title,
  workout.type ?? null
]

/** Older approvals do not tell whether the workout was done, so they only fit one that is not. */
const describeEarlierWorkout = (_args: any, workout: any) =>
  workout && !isCompletedPlannedWorkout(workout) ? describeUncompletedWorkout(workout) : undefined

const readWellnessEvent: ReadTarget = (userId, { id }) =>
  prisma.athleteJourneyEvent.findUnique({ where: { id, userId } })

const describeWellnessEvent = (_args: any, event: any) =>
  event && [
    event.timestamp.toISOString(),
    event.eventType,
    event.category,
    event.severity,
    event.description ?? null
  ]

/** Tools that tell themselves when their target is gone already. */
const TELLS_MISSING_TARGET = new Set([
  'delete_planned_workout',
  'delete_workout',
  'skip_planned_workout',
  'update_workout_notes',
  'update_workout_tags',
  'update_workout_plan_link',
  'update_event',
  'update_goal',
  'update_wellness_event',
  'delete_wellness_event'
])

/** The record that holds the target of an action, for tools that can check it as they write. */
const RECORD_READERS: Record<
  string,
  (userId: string, args: any, sessionIds: SessionIds) => Promise<unknown>
> = {
  lock_meal_to_plan: async (userId, args, sessionIds) => {
    const day = parseCalendarDate(String(args.date))
    if (!day) return null
    const sessions = sessionsOfMeal(args, sessionIds)
    const [plan, windows] = await Promise.all([
      nutritionPlanService.findPlanForDate(userId, day),
      sessions.length > 0
        ? nutritionPlanService.dayWindowsWith(userId, day, (windows) =>
            windowOfSessions(windows, String(args.window_type), sessions)
          )
        : []
    ])
    return { meals: plan?.meals ?? [], windows }
  },
  update_training_week: readTrainingWeek,
  update_daily_wellness: readWellnessDay,
  delete_planned_workout: readPlannedWorkout,
  delete_workout: readPlannedOrCompletedWorkout,
  update_workout_notes: readNoted,
  update_workout_plan_link: readWorkoutLink,
  update_event: readEvent,
  update_goal: readGoal,
  update_workout_tags: (userId, { workout_id }) =>
    workoutRepository.getById(workout_id, userId, { select: { tags: true } }),
  skip_planned_workout: readPlannedWorkout,
  update_wellness_event: readWellnessEvent,
  delete_wellness_event: readWellnessEvent,
  delete_nutrition_item: (userId, { date }) => readDay(userId, date),
  patch_nutrition_items: (userId, { date }) => readDay(userId, date),
  delete_hydration: (userId, { date }) => readDay(userId, date),
  log_hydration_intake: (userId, { date }) => readDay(userId, date)
}

// The draft swaps its own picks whenever the targets change. The athlete chose none of them.
const chosenMeals = (day: any): any[] =>
  (day?.meals || []).filter((meal: any) => !isUntouchedGeneratedMeal(meal))

const describeMeals = (meals: any[]) =>
  meals
    .map((meal) => {
      const { title = null, savedAt } = meal.mealJson ?? {}
      // Another portion can have the same title. Older meals have no `savedAt`.
      return [meal.id, title, meal.status, ...(savedAt ? [savedAt] : [])]
    })
    .sort()

const describeMealsOfType = ({ window_type }: any, day: any) => {
  const [type, slot] = String(window_type).split(':')
  return describeMeals(
    chosenMeals(day).filter((meal) => {
      // Numbers such as PRE_WORKOUT#2 are counted anew when sessions change.
      const [mealType, mealSlot] = String(meal.windowType).split(':')
      return (
        mealType!.split('#')[0] === type!.split('#')[0] && (!slot || !mealSlot || mealSlot === slot)
      )
    })
  )
}

/** The entries with these IDs. An entry keeps its ID when another food takes its place. */
const describeItemsWithIds = (ids: unknown[], items: any[]) =>
  describeItems(items.filter((item) => item && ids.includes(item.id)))

const drinksToDelete = ({ volume_ml }: any, day: any) =>
  readDrinks(day).filter(
    (item) =>
      !volume_ml ||
      Math.abs((normalizeFluidFields(item).hydrationContributionMl || 0) - volume_ml) < 1
  )

const patchedItems = ({ meal_type, updates }: any, day: any) =>
  describeItemsWithIds(
    (updates || []).map((update: any) => update?.item_id),
    (day?.[meal_type] as any[]) || []
  )

/** The target within such a record, undefined like in TARGET_READERS. */
const TARGETS_IN_RECORD: Record<
  string,
  (args: any, record: any, sessionIds?: SessionIds) => unknown
> = {
  lock_meal_to_plan: (args, day, sessionIds) => {
    if (!parseCalendarDate(String(args.date))) return undefined
    const sessions = sessionsOfMeal(args, sessionIds)
    const windows = day?.windows ?? []
    const window =
      sessions.length > 0 && windowOfSessions(windows, String(args.window_type), sessions)
    if (!window || windowWorkoutIds(window).length === 0) return describeMealsOfType(args, day)
    // The one that the new meal replaces
    const meal = mealOfWindow(chosenMeals(day), window, windows)
    return describeMeals(meal ? [meal] : [])
  },

  update_training_week: (_args, week) => week && describeTrainingWeek(week),

  update_daily_wellness: describeReplacedWellness,
  delete_planned_workout: describePlannedWorkout,
  delete_workout: describeDeletedWorkout,
  update_workout_notes: describeReplacedNote,
  update_workout_plan_link: describeWorkoutLink,
  update_event: describeChangedEvent,
  update_goal: describeFields(GOAL_FIELDS),
  update_workout_tags: describeReplacedTags,
  skip_planned_workout: describePlannedWorkout,
  update_wellness_event: describeWellnessEvent,
  delete_wellness_event: describeWellnessEvent,

  delete_nutrition_item: ({ meal_type, item_id, item_name }, day) => {
    const items = (day?.[meal_type] as any[]) || []
    if (item_id) return describeItemsWithIds([item_id], items)
    const name = item_name?.toLowerCase()
    return describeItems(
      items.filter((item) =>
        name
          ? String(item?.name || item?.product_name || '').toLowerCase() === name
          : meal_type !== 'snacks' || isOrdinarySnack(item)
      )
    )
  },

  patch_nutrition_items: (args, day) => ({
    items: patchedItems(args, day),
    values: describePatchedValues(
      (args.updates || []).filter(Boolean),
      (day?.[args.meal_type] as any[]) || []
    )
  }),

  delete_hydration: (args, day) => {
    if (args.item_id) {
      return describeItemsWithIds(
        [args.item_id],
        MEALS.flatMap((meal) => (day?.[meal] as any[]) || [])
      )
    }
    const drinks = describeItems(drinksToDelete(args, day))
    // Clearing the day also takes away the water that no entry explains.
    return args.volume_ml ? drinks : { drinks, otherMl: waterBeyondItems(day ?? {}) }
  },

  // SET removes the plain drinks of the day, and its total takes the place of all other fluid. The
  // water that is only assumed with a meal is left out: any food logged meanwhile would change it.
  log_hydration_intake: ({ mode }, day) =>
    mode === 'SET'
      ? {
          drinks: describeItems(readDrinks(day)),
          otherMl: waterBeyondItems(day ?? {}),
          foodMl: fluidsInFood(day ?? {}).sort((a, b) => a - b)
        }
      : undefined
}

/** The same targets as earlier versions stored them, for the approvals that still wait. */
const EARLIER_TARGETS_IN_RECORD: typeof TARGETS_IN_RECORD = {
  update_training_week: ({ week_id }, week) => (week_id ? undefined : (week?.id ?? null)),
  delete_planned_workout: describeEarlierWorkout,
  // Without the finished ones: nothing told what an earlier approval would delete of them
  delete_workout: (args, workout) =>
    workout && 'isDuplicate' in workout ? undefined : describeEarlierWorkout(args, workout),
  skip_planned_workout: describeEarlierWorkout,
  lock_meal_to_plan: describeMealsOfType,
  patch_nutrition_items: patchedItems,
  delete_hydration: (args, day) => {
    const drinks = drinksToDelete(args, day)
    return drinks.length > 0 || args.volume_ml ? describeItems(drinks) : (day?.waterMl ?? null)
  },
  log_hydration_intake: (_args, day) => describeItems(readDrinks(day))
}

const hashTarget = (target: unknown) => (target === undefined ? undefined : hashToolArgs(target))

type Approval = { toolName: string; args: any } & PreparedTarget

/** Whether the target in this record is the one that the approval was prepared with. */
function isSameTarget(
  { toolName, args, targetHash, plannedWorkoutIds }: Approval,
  record: unknown
) {
  return [TARGETS_IN_RECORD, EARLIER_TARGETS_IN_RECORD].some(
    (targets) => targetHash === hashTarget(targets[toolName]?.(args, record, plannedWorkoutIds))
  )
}

async function readTargetHash(
  userId: string,
  { toolName, args, plannedWorkoutIds }: Approval
): Promise<string | undefined> {
  const targetIn = TARGETS_IN_RECORD[toolName]
  if (!targetIn) return hashTarget(await TARGET_READERS[toolName]?.(userId, args))
  // The arguments alone tell whether they name the target.
  if (targetIn(args, null) === undefined) return undefined
  const record = await RECORD_READERS[toolName]!(userId, args, plannedWorkoutIds)
  return hashTarget(targetIn(args, record, plannedWorkoutIds))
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
  const day =
    toolName === 'lock_meal_to_plan' &&
    !args.planned_workout_ids?.length &&
    parseCalendarDate(String(args.date))
  const plannedWorkoutIds = day
    ? await nutritionPlanService.workoutIdsOfWindow(userId, day, String(args.window_type))
    : []
  const targetHash = await readTargetHash(userId, { toolName, args, plannedWorkoutIds })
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
export async function refuseChangedTarget(userId: string, approval: Approval) {
  const { toolName, args, targetHash, isTargetUnknown, plannedWorkoutIds } = approval
  if (isTargetUnknown) return refuseUnchecked()
  if (!targetHash) return null
  const readRecord = RECORD_READERS[toolName]
  if (!readRecord) {
    return targetHash === (await readTargetHash(userId, approval)) ? null : refuseChanged()
  }
  const record = await readRecord(userId, args, plannedWorkoutIds)
  if (!record && TELLS_MISSING_TARGET.has(toolName)) return null
  return isSameTarget(approval, record) ? null : refuseChanged()
}

/** `refuseChangedTarget` for the record as a tool has read it for its write. */
export function refuseChangedRecord(approval: Approval, record: unknown) {
  const { toolName, targetHash } = approval
  if (!targetHash || !TARGETS_IN_RECORD[toolName] || isSameTarget(approval, record)) return null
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
        targetHash: await readTargetHash(userId, approval)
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
