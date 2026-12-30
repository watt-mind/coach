import { createError } from 'h3'
import type { GoalError } from '../../shared/goal-checks'
import { findGoalErrors } from '../../shared/goal-checks'
import { BODY_RANGE_ERRORS } from './body-range-errors'
import { formatUserDate } from './date'

const TOO_LOW = 'A goal needs a target above zero, and its other values must not be negative.'

export const GOAL_MESSAGES: Record<GoalError, string> = {
  title: 'Enter a title for the goal.',
  deadline: 'The deadline must not be in the past.',
  weight: BODY_RANGE_ERRORS.weight,
  positive: TOO_LOW,
  negative: TOO_LOW,
  hours: 'A week has only 168 hours.',
  workouts: 'A week can have at most 50 workouts.',
  load: 'The weekly training load must be between 0 and 10,000.'
}

/** Refuses a goal with a field that cannot be right, naming the first one for the athlete. */
export function assertPossibleGoal(
  goal: Parameters<typeof findGoalErrors>[0],
  timezone: string,
  stored?: Parameters<typeof findGoalErrors>[2]
) {
  const errors = findGoalErrors(goal, formatUserDate(new Date(), timezone), stored)
  const [first] = Object.values(errors)
  if (!first) return
  throw createError({
    statusCode: 400,
    message: GOAL_MESSAGES[first],
    data: Object.keys(errors).map((field) => ({ path: [field], code: 'invalid_goal_value' }))
  })
}
