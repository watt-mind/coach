import {
  getGoalLiveMetric,
  getWeeklyMetric,
  resolveGoalCurrentValue,
  type GoalWeek,
  type WeeklyMetric
} from '../../shared/goal-current-value'
import { getGoalProgress } from '../../shared/goal-progress'

type GoalTarget = {
  type?: string | null
  title?: string | null
  metric?: string | null
  status?: string | null
  startValue?: number | null
  targetValue?: number | null
  currentValue?: number | null
}

type AvailableDay = {
  slots?: unknown
  morning?: boolean | null
  afternoon?: boolean | null
  evening?: boolean | null
}

const WEEKLY_UNITS: Record<WeeklyMetric, string> = {
  hours: 'hours of training',
  workouts: 'workouts',
  tss: 'TSS'
}

const LIVE_METRIC_NAMES = { weight: 'weight_kg', ftp: 'FTP (Watts)' }

const NO_UNIT = '(no unit chosen)'

const round = (value: number) => Math.round(value * 100) / 100

/** Days of the week with time to train. A day the athlete has not set counts as free. */
function countAvailableDays(availability: AvailableDay[]): number {
  const daysOff = availability.filter(
    (day) =>
      !(Array.isArray(day.slots) && day.slots.length > 0) &&
      !day.morning &&
      !day.afternoon &&
      !day.evening
  )
  return 7 - daysOff.length
}

/**
 * How far a goal is, in brackets, for AI prompts; empty when its current value is not known. The
 * numbers are those of the goal card.
 */
export function describeGoalProgress(
  goal: GoalTarget,
  live: { weight?: number | null; ftp?: number | null; week?: GoalWeek | null }
): string {
  const currentValue = resolveGoalCurrentValue(
    { ...goal, currentValue: goal.currentValue ?? null },
    live
  )
  const isWeekly = getWeeklyMetric(goal) !== null
  if (currentValue === null || (!currentValue && !isWeekly)) return ''

  const percent = getGoalProgress({ ...goal, currentValue })
  const parts = [
    isWeekly
      ? `Completed this week since Monday: ${round(currentValue)}`
      : `Current: ${round(currentValue)}`,
    !isWeekly && goal.startValue && `Start: ${round(goal.startValue)}`,
    percent !== null && `Progress: ${percent}%`
  ]
  return ` (${parts.filter(Boolean).join(', ')})`
}

/**
 * The number a goal aims for, for AI prompts; empty for a goal without one. With `availability`,
 * a weekly commitment also says how far the plan may go to meet it. The current value is only
 * given with `profile`, because the stored one of a weight or FTP goal can be out of date.
 */
export function describeGoalTarget(
  goal: GoalTarget,
  options: {
    availability?: AvailableDay[]
    profile?: { weight?: number | null; ftp?: number | null }
  } = {}
): string {
  if (!goal.targetValue) return ''
  const target = round(goal.targetValue)
  const metric = goal.metric?.trim()

  if (goal.type === 'CONSISTENCY') {
    const weeklyMetric = getWeeklyMetric(goal)
    const weeklyUnit = weeklyMetric && WEEKLY_UNITS[weeklyMetric]
    // Suggested goals name their own metric, which can count something else than weeks.
    const commitment =
      metric && !weeklyUnit
        ? `Commitment: ${target} ${metric}.`
        : `Weekly commitment: ${target} ${weeklyUnit || NO_UNIT}.`
    if (!options.availability) return commitment

    const days = countAvailableDays(options.availability)
    const limit =
      weeklyUnit === WEEKLY_UNITS.workouts && days < target
        ? ` The athlete can train on only ${days} days a week. That is the limit: use no other days to reach the commitment.`
        : ''
    return `${commitment} Plan for it as far as the available days and the weekly volume allow; these come first.${limit}`
  }

  const liveMetric = getGoalLiveMetric(goal)
  const name = metric || (liveMetric && LIVE_METRIC_NAMES[liveMetric])
  return `Target: ${name ? `${name} = ${target}` : `${target} ${NO_UNIT}`}${options.profile ? describeGoalProgress(goal, options.profile) : ''}`
}
