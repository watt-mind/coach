import { getWeeklyMetric } from './goal-current-value'

/**
 * Percentage of the way from start to target, from 0 to 100: moving away from the target counts as
 * 0%, going past it as 100%. Null when a value is missing or when there is no way to go.
 */
export function calculateGoalProgress(
  start: number | null | undefined,
  current: number | null | undefined,
  target: number | null | undefined
): number | null {
  if (start == null || current == null || target == null || target === start) return null

  const percent = Math.round(((current - start) / (target - start)) * 100)
  // `+ 0` turns -0 into 0
  return Math.min(100, Math.max(0, percent)) + 0
}

/**
 * How far a goal is, for its card and for the AI alike. `currentValue` is the one that
 * resolveGoalCurrentValue gives. Every week of a weekly commitment starts from zero.
 */
export function getGoalProgress(goal: {
  type?: string | null
  metric?: string | null
  startValue?: number | null
  currentValue?: number | null
  targetValue?: number | null
}): number | null {
  const start = getWeeklyMetric(goal) ? 0 : goal.startValue
  return calculateGoalProgress(start, goal.currentValue, goal.targetValue)
}
