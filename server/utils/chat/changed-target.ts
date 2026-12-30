import { JourneyEventCategory } from '@prisma/client'
import { sportFamily } from '../../../shared/sport-family'
import { parseCalendarDate } from '../date'

/**
 * What a call of a changing tool is about. Only fields that both calls give are compared, and a
 * value that can't be read counts as not given: it is often the very mistake that a repair corrects.
 */
type TargetRule = {
  /** Another value is another target, and the same value is the same one, whatever else differs. */
  ids?: string[]
  days?: string[]
  /** Days in any order, since a repair can swap them. One that both have is enough. */
  range?: string[]
  names?: string[]
  /** Fields of a new entry. One of them can be corrected, but not most of them. */
  details?: string[]
  /** What the call changes of its target. A repair has to cover all of it. */
  parts?: (args: any) => string[]
}

const givenKeys =
  (...keys: string[]) =>
  (args: any) =>
    keys.filter((key) => args[key] !== undefined)

/** What an edit or a move changes of a planned workout, so that one can stand in for the other. */
const plannedWorkoutParts = (args: any) =>
  givenKeys(
    'date',
    'time_of_day',
    'title',
    'description',
    'type',
    'duration_minutes',
    'tss'
  )({
    ...args,
    date: args.date ?? args.new_date,
    time_of_day: args.time_of_day ?? args.new_time_of_day
  })

const listOf = (value: unknown, key: string) =>
  (Array.isArray(value) ? value : [])
    .map((entry) => entry?.[key])
    .filter((entry): entry is string => typeof entry === 'string' && !!entry)

const foodsOf = (args: any): Food[] =>
  (Array.isArray(args.items) ? args.items : []).filter(
    (item: any) => typeof item?.name === 'string' && item.name
  )

const NEW_WORKOUT: TargetRule = { days: ['date'], details: ['type', 'title', 'time_of_day'] }
const NEW_TICKET: TargetRule = { names: ['title'] }

const TARGET_RULES: Record<string, TargetRule> = {
  update_training_availability: { ids: ['day_of_week'] },
  update_training_week: {
    ids: ['week_id', 'workout_id'],
    parts: givenKeys(
      'tss_target',
      'volume_target_minutes',
      'focus_key',
      'focus_label',
      'is_recovery'
    )
  },
  generate_training_week: { range: ['start_date', 'end_date'] },
  modify_training_plan_structure: {
    ids: ['plan_id'],
    parts: ({ operations }) => listOf(operations, 'block_id')
  },
  reschedule_planned_workout: {
    ids: ['workout_id'],
    days: ['current_date'],
    names: ['title_contains'],
    parts: plannedWorkoutParts
  },
  swap_planned_workouts: { ids: ['workout_id', 'other_workout_id'] },
  create_planned_workout: NEW_WORKOUT,
  create_manual_workout: NEW_WORKOUT,
  update_workout_plan_link: { ids: ['workout_id'], parts: givenKeys('planned_workout_id') },
  create_goal: { ids: ['type'], details: ['title', 'metric', 'target_date'] },
  create_event: { days: ['date'], details: ['title', 'race_type'] },
  update_goal: {
    ids: ['goal_id'],
    parts: givenKeys('title', 'target_value', 'target_date', 'priority', 'description')
  },
  update_event: {
    ids: ['event_id'],
    parts: givenKeys(
      'title',
      'date',
      'end_date',
      'start_time',
      'priority',
      'race_type',
      'distance_km',
      'elevation_m',
      'expected_hours',
      'terrain',
      'location',
      'description'
    )
  },
  save_to_workout_library: { details: ['type', 'title'] },
  update_planned_workout: {
    ids: ['workout_id'],
    parts: plannedWorkoutParts
  },
  update_workout: {
    ids: ['workout_id'],
    parts: givenKeys(
      'title',
      'type',
      'date',
      'description',
      'duration_seconds',
      'distance_meters',
      'training_load',
      'tss',
      'rpe',
      'feel'
    )
  },
  update_user_profile: {
    parts: (args) => [
      ...givenKeys(
        'weight',
        'height',
        'ftp',
        'maxHr',
        'restingHr',
        'lthr',
        'city',
        'state',
        'country',
        'language',
        'aiPersona',
        'distanceUnits',
        'weightUnits',
        'temperatureUnits'
      )(args),
      ...(args.sex === undefined && args.gender === undefined ? [] : ['sex'])
    ]
  },
  update_sport_settings: {
    ids: ['id'],
    names: ['name'],
    parts: givenKeys('ftp', 'maxHr', 'lthr', 'thresholdPace', 'restingHr')
  },
  log_nutrition_meal: {
    days: ['date'],
    names: ['meal_type']
  },
  patch_nutrition_items: {
    days: ['date'],
    names: ['meal_type'],
    parts: ({ updates }) => listOf(updates, 'item_id')
  },
  delete_nutrition_item: {
    ids: ['item_id'],
    days: ['date'],
    names: ['meal_type', 'item_name']
  },
  log_hydration_intake: { days: ['date'], details: ['volume_ml', 'logged_at'] },
  delete_hydration: { ids: ['item_id'], days: ['date'], details: ['volume_ml'] },
  lock_meal_to_plan: { days: ['date'], names: ['window_type'] },
  create_nutrition_plan: { range: ['start_date', 'end_date'] },
  update_daily_wellness: {
    days: ['date'],
    parts: givenKeys(
      'sleep_hours',
      'sleep_quality',
      'resting_hr',
      'hrv',
      'mood',
      'motivation',
      'fatigue',
      'soreness',
      'stress'
    )
  },
  record_wellness_event: {
    ids: ['category'],
    days: ['timestamp'],
    details: ['event_type', 'severity', 'description']
  },
  remember_memory: { details: ['content'] },
  forget_memory: { ids: ['memoryId'], details: ['content'] },
  generate_report: { names: ['type'] },
  ticket_create: NEW_TICKET,
  report_bug: NEW_TICKET
}

const DEFAULT_RULE: TargetRule = {
  ids: [
    'workout_id',
    'id',
    'item_id',
    'meal_id',
    'recommendation_id',
    'ticket_id',
    'plan_id',
    'memoryId'
  ],
  days: ['date']
}

function readId(key: string, value: unknown) {
  const id = value == null ? '' : String(value).trim()
  // "Monday", or a 7 for Sunday, is refused and then corrected
  if (key === 'day_of_week' && !/^[0-6]$/.test(id)) return undefined
  if (key === 'category' && !(id in JourneyEventCategory)) return undefined
  return id || undefined
}

/** `2026-01-06`, or `01-06` when the year is missing. */
function readDay(value: unknown) {
  const match = /^(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(
    String(value ?? '').trim()
  )
  if (!match) return undefined
  const [, year, month, day] = match
  const monthDay = `${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`
  // Any leap year accepts every day that exists
  if (!parseCalendarDate(`${year ?? 2024}-${monthDay}`)) return undefined
  return year ? `${year}-${monthDay}` : monthDay
}

const isSameDay = (a: string, b: string) => a.endsWith(b) || b.endsWith(a)

const wordsOf = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value)
        .toLowerCase()
        .split(/[^\p{L}\p{M}\p{N}]+/u)
        .filter(Boolean)
    : []

/** Whether one letter was added, left out or replaced. */
function isOneLetterApart(a: string, b: string) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length < 4 || long.length - short.length > 1) return false
  let start = 0
  while (start < short.length && short[start] === long[start]) start++
  return short.slice(start + (short.length === long.length ? 1 : 0)) === long.slice(start + 1)
}

/** The same name, a longer or shorter form of it, or one with a corrected letter. */
function isSameName(a: string[], b: string[]) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.every((word) => long.includes(word))) return true
  const numbers = (words: string[]) => words.join(' ').replace(/\D+/g, ' ').trim()
  return numbers(a) === numbers(b) && isOneLetterApart(a.join(' '), b.join(' '))
}

/** Undefined when one of the calls does not tell. */
function isSameDetail(key: string, a: unknown, b: unknown) {
  if (key === 'volume_ml' || key === 'severity') {
    const [left, right] = [Number(a), Number(b)]
    return left > 0 && right > 0 ? left === right : undefined
  }
  if (key === 'time_of_day' || key === 'logged_at') {
    const clockOf = (value: unknown) =>
      /(?:^|[T ])([01]?\d|2[0-3]):([0-5]\d)/.exec(String(value ?? ''))?.slice(1)
    const [left, right] = [clockOf(a), clockOf(b)]
    return left && right ? left.map(Number).join() === right.map(Number).join() : undefined
  }
  const [left, right] = [wordsOf(a), wordsOf(b)]
  if (left.length === 0 || right.length === 0) return undefined
  if (key === 'type' && sportFamily(String(a)) && sportFamily(String(a)) === sportFamily(String(b)))
    return true
  if (isSameName(left, right)) return true
  if (key !== 'content' && key !== 'description') return false
  // A sentence can be written again in other words
  const [short, long] = left.length <= right.length ? [left, right] : [right, left]
  return short.length >= 4 && short.filter((word) => long.includes(word)).length * 2 > short.length
}

function isSameTarget({ ids, days, range, names, details }: TargetRule, a: any, b: any) {
  const sharedIds = (ids ?? []).flatMap((key) => {
    const [left, right] = [readId(key, a[key]), readId(key, b[key])]
    return left && right ? [{ key, isSame: left === right }] : []
  })
  if (sharedIds.some(({ isSame }) => !isSame)) return false
  // Many entries can have the same category
  if (sharedIds.some(({ key }) => key !== 'category')) return true

  for (const key of days ?? []) {
    const [left, right] = [readDay(a[key]), readDay(b[key])]
    if (left && right && !isSameDay(left, right)) return false
  }
  if (range) {
    const [left, right] = [a, b].map((args) => range.flatMap((key) => readDay(args[key]) ?? []))
    if (
      left!.length > 0 &&
      right!.length > 0 &&
      !left!.some((day) => right!.some((other) => isSameDay(day, other)))
    )
      return false
  }
  for (const key of names ?? []) {
    const [left, right] = [wordsOf(a[key]), wordsOf(b[key])]
    if (left.length > 0 && right.length > 0 && !isSameName(left, right)) return false
  }
  const compared = (details ?? [])
    .map((key) => isSameDetail(key, a[key], b[key]))
    .filter((isSame) => isSame !== undefined)
  return compared.filter((isSame) => !isSame).length * 2 <= compared.length
}

const readArgs = (args: unknown): any =>
  args && typeof args === 'object' && !Array.isArray(args) ? args : {}

export type FailedChange = {
  toolName: string
  args: unknown
  openParts?: string[]
  openFoods?: Food[]
}

type Food = { name: string; logged_at?: unknown; quantity?: unknown }

/** How well a saved food fits a failed one. Null when it is another one. */
function fitOfFoods(failed: Food, saved: Food) {
  const [name, savedName] = [wordsOf(failed.name), wordsOf(saved.name)]
  if (!isSameName(name, savedName)) return null
  // Clock times of two time zones can't be compared.
  const offsetOf = ({ logged_at }: Food) =>
    /(?:Z|[+-]\d{2}:?\d{2})$/i.exec(String(logged_at ?? '').trim())?.[0]
  const isSameTime =
    offsetOf(failed) === offsetOf(saved)
      ? isSameDetail('logged_at', failed.logged_at, saved.logged_at)
      : undefined
  if (isSameTime === false) return null
  // A repair can correct the portion, so another one only fits less well.
  const isSamePortion = isSameDetail('quantity', failed.quantity, saved.quantity)
  return (
    (name.join() === savedName.join() ? 4 : 0) +
    (isSameTime ? 2 : 0) +
    (isSamePortion ? 1 : isSamePortion === false ? -1 : 0)
  )
}

/** The failed foods that no saved one stands for. Each saved food stands for one of them. */
function foodsLeft(failed: Food[], saved: Food[]) {
  const pairs = failed
    .flatMap((food, index) =>
      saved.flatMap((other, savedIndex) => {
        const fit = fitOfFoods(food, other)
        return fit === null ? [] : [{ index, savedIndex, fit }]
      })
    )
    .sort((a, b) => b.fit - a.fit)
  const [done, used] = [new Set<number>(), new Set<number>()]
  for (const { index, savedIndex } of pairs) {
    if (done.has(index) || used.has(savedIndex)) continue
    done.add(index)
    used.add(savedIndex)
  }
  return failed.filter((_, index) => !done.has(index))
}

const WORKOUT_STRUCTURE_TOOL = /^adjust_planned_workout$|planned_workout_structure$/
const WORKOUT_EDIT_TOOL = /^(update|reschedule)_planned_workout$/

/** What is still not done of a failed change after a later one was saved, or null when all is. */
export function leftAfterRepair(
  failure: FailedChange,
  saved: { toolName: string; args: unknown }
): FailedChange | null {
  // A structure or a move can also be repaired by another tool that writes it
  const isSameKind =
    failure.toolName === saved.toolName ||
    [WORKOUT_STRUCTURE_TOOL, WORKOUT_EDIT_TOOL].some(
      (kind) => kind.test(failure.toolName) && kind.test(saved.toolName)
    )
  const rule = TARGET_RULES[failure.toolName] ?? DEFAULT_RULE
  const [failedArgs, savedArgs] = [readArgs(failure.args), readArgs(saved.args)]
  if (!isSameKind || !isSameTarget(rule, failedArgs, savedArgs)) return failure

  if (failure.toolName === 'log_nutrition_meal') {
    const savedFoods = foodsOf(savedArgs)
    if (savedFoods.length === 0) return null
    const openFoods = foodsLeft(failure.openFoods ?? foodsOf(failedArgs), savedFoods)
    return openFoods.length > 0 ? { ...failure, openFoods } : null
  }

  const parts = failure.openParts ?? rule.parts?.(failedArgs) ?? []
  const savedParts = rule.parts?.(savedArgs) ?? []
  if (savedParts.length === 0) return null
  const openParts = parts.filter((part) => !savedParts.includes(part))
  return openParts.length > 0 ? { ...failure, openParts } : null
}
