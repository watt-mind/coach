import { isOutOfRange } from './body-ranges'
import {
  getGoalLiveMetric,
  getWeeklyMetric,
  measuresSomethingElse,
  type WeeklyMetric
} from './goal-current-value'

const VALUE_FIELDS = ['startValue', 'currentValue', 'targetValue'] as const

export type CheckedGoalField = 'title' | 'targetDate' | (typeof VALUE_FIELDS)[number]
export type GoalError =
  'title' | 'deadline' | 'weight' | 'positive' | 'negative' | 'hours' | 'workouts' | 'load'

/** What fits in a week, for consistency goals and the weeks of a plan. */
export const MAX_WEEKLY_HOURS = 168
export const MAX_WEEKLY_TSS = 10_000

const WEEKLY_LIMITS: Record<WeeklyMetric, { max: number; error: GoalError }> = {
  hours: { max: MAX_WEEKLY_HOURS, error: 'hours' },
  workouts: { max: 50, error: 'workouts' },
  tss: { max: MAX_WEEKLY_TSS, error: 'load' }
}

type CheckedGoal = {
  type?: string | null
  metric?: string | null
  title?: string | null
  /** YYYY-MM-DD */
  targetDate?: string | null
  startValue?: number | null
  currentValue?: number | null
  targetValue?: number | null
}

/**
 * What cannot be right about the entered fields of a goal, with weights in kilograms. Values equal
 * to the stored ones are left alone, so that an old goal can still be edited, unless the goal is now
 * measured in something else.
 */
export function findGoalErrors(
  goal: CheckedGoal,
  today: string,
  stored?: CheckedGoal | null
): Partial<Record<CheckedGoalField, GoalError>> {
  const errors: Partial<Record<CheckedGoalField, GoalError>> = {}

  if (!goal.title?.trim() && (!stored || (goal.title !== undefined && stored.title?.trim()))) {
    errors.title = 'title'
  }
  if (goal.targetDate && goal.targetDate !== stored?.targetDate && goal.targetDate < today) {
    errors.targetDate = 'deadline'
  }

  const type = goal.type ?? stored?.type
  // A cleared metric is not an omitted one.
  const metric = goal.metric === undefined ? stored?.metric : goal.metric
  const isWeight = getGoalLiveMetric({ type, metric, title: goal.title }) === 'weight'
  const weeklyMetric = getWeeklyMetric({ type, metric })
  const weekly = weeklyMetric && WEEKLY_LIMITS[weeklyMetric]
  const isOtherMeasure =
    !!stored && measuresSomethingElse(stored, { type, metric, title: goal.title ?? stored.title })
  for (const field of VALUE_FIELDS) {
    // The target is kept when a change names no new one; the other values start anew.
    const value =
      field === 'targetValue' && isOtherMeasure && goal[field] === undefined
        ? stored.targetValue
        : goal[field]
    if (value == null || (!isOtherMeasure && value === stored?.[field])) continue
    if (isWeight) {
      if (isOutOfRange('weight', value)) errors[field] = 'weight'
    } else if (field === 'targetValue' && value <= 0 && type !== 'EVENT') errors[field] = 'positive'
    else if (value < 0) errors[field] = 'negative'
    else if (weekly && value > weekly.max) errors[field] = weekly.error
  }
  return errors
}
