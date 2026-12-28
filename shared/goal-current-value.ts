export type GoalLiveMetric = 'weight' | 'ftp'

/** Metric names as the wizards and the AI suggestions write them. */
const WEIGHT_METRIC = /^((body[ _]?)?weight|body[ _]?mass)([ _]?\(?kg\)?)?$/i
const FTP_METRIC = /^(ftp([ _]?\(?(w|watts)\)?)?|functional[ _]threshold[ _]power)$/i
/** Says how the goal is measured, but not what: "power" can also be a sprint or 5 minutes. */
const UNIT_ONLY_METRIC = /^(kg|((power[ _]?)?\(?(w|watts)\)?)|power)$/i

/** What a weekly commitment counts, across all sports. */
export type WeeklyMetric = 'hours' | 'workouts' | 'tss'
/** The completed training of one calendar week, from Monday. */
export type GoalWeek = Record<WeeklyMetric, number>

const WEEKLY_METRICS: [WeeklyMetric, RegExp][] = [
  ['hours', /^(weekly[ _])?(training[ _])?hours([ _]per[ _]week|\/week)?$/i],
  ['workouts', /^(weekly[ _])?workouts([ _]per[ _]week|\/week)?$/i],
  ['tss', /^(weekly[ _])?tss([ _]per[ _]week|\/week)?$/i]
]

type GoalLike = { type?: string | null; metric?: string | null; title?: string | null }

/**
 * Which profile value a goal follows, if any. A named metric decides alone; the type and then
 * the title only speak for goals saved without one or with only its unit.
 */
export function getGoalLiveMetric(goal: GoalLike): GoalLiveMetric | null {
  const metric = goal.metric?.trim()
  if (metric && !UNIT_ONLY_METRIC.test(metric)) {
    if (WEIGHT_METRIC.test(metric)) return 'weight'
    return FTP_METRIC.test(metric) ? 'ftp' : null
  }
  if (goal.type === 'BODY_COMPOSITION') return 'weight'
  return goal.title?.toLowerCase().includes('ftp') ? 'ftp' : null
}

/** What the goal counts per week, if the completed workouts can tell it. */
export function getWeeklyMetric(goal: GoalLike): WeeklyMetric | null {
  const metric = goal.metric?.trim()
  if (goal.type !== 'CONSISTENCY' || !metric) return null
  return WEEKLY_METRICS.find(([, pattern]) => pattern.test(metric))?.[0] ?? null
}

/** Goals that come without a status are active ones. */
export function isActiveGoal(goal: { status?: string | null }): boolean {
  return !goal.status || goal.status === 'ACTIVE'
}

/**
 * The current value of an active goal: the profile's or this week's for a goal that follows it,
 * else the stored one. A goal that has ended keeps the value it ended with. A weekly commitment
 * without `week` has no known value, because the stored one is that of the day it was made.
 */
export function resolveGoalCurrentValue(
  goal: GoalLike & { status?: string | null; currentValue: number | null },
  live: { weight?: number | null; ftp?: number | null; week?: GoalWeek | null }
): number | null {
  if (!isActiveGoal(goal)) return goal.currentValue
  const weeklyMetric = getWeeklyMetric(goal)
  if (weeklyMetric) return live.week?.[weeklyMetric] ?? null
  const liveMetric = getGoalLiveMetric(goal)
  return (liveMetric && live[liveMetric]) || goal.currentValue
}

/**
 * Whether an edited goal is measured in something else than before, so that its old values say
 * nothing about it. A goal that named no measure had nothing else.
 */
export function measuresSomethingElse(before: GoalLike, after: GoalLike): boolean {
  const measure = (goal: GoalLike) =>
    getGoalLiveMetric(goal) ?? getWeeklyMetric(goal) ?? goal.metric?.trim().toLowerCase()
  const old = measure({ ...before, title: after.title })
  const next = measure(after)
  return Boolean(old && next && old !== next)
}

/** The active goal whose target the weight chart shows: the first one with a target weight. */
export function findWeightGoal<
  T extends GoalLike & { status?: string | null; targetValue?: number | null }
>(goals: T[] | null | undefined): T | null {
  return (
    goals?.find(
      (goal) => isActiveGoal(goal) && goal.targetValue && getGoalLiveMetric(goal) === 'weight'
    ) ?? null
  )
}
