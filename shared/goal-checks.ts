import { isOutOfRange } from './body-ranges'
import { getGoalLiveMetric } from './goal-current-value'

const VALUE_FIELDS = ['startValue', 'currentValue', 'targetValue'] as const

export type CheckedGoalField = 'title' | 'targetDate' | (typeof VALUE_FIELDS)[number]
export type GoalError = 'title' | 'deadline' | 'weight' | 'positive' | 'negative' | 'hours'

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
 * to the stored ones are left alone, so that an old goal can still be edited.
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
  const metric = goal.metric ?? stored?.metric
  const isWeight = getGoalLiveMetric({ type, metric, title: goal.title }) === 'weight'
  for (const field of VALUE_FIELDS) {
    const value = goal[field]
    if (value == null || value === stored?.[field]) continue
    if (isWeight) {
      if (isOutOfRange('weight', value)) errors[field] = 'weight'
    } else if (field === 'targetValue' && value <= 0 && type !== 'EVENT') errors[field] = 'positive'
    else if (value < 0) errors[field] = 'negative'
    // Consistency goals are per week
    else if (type === 'CONSISTENCY' && metric === 'Hours' && value > 168) errors[field] = 'hours'
  }
  return errors
}
