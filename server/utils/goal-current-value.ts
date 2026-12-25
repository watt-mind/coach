export type GoalLiveMetric = 'weight' | 'ftp'

/** Metric names as the wizards and the AI suggestions write them. */
const WEIGHT_METRIC = /^((body[ _]?)?weight|body[ _]?mass)([ _]?\(?kg\)?)?$/i
const FTP_METRIC = /^(ftp([ _]?\(?(w|watts)\)?)?|functional[ _]threshold[ _]power)$/i
/** Says how the goal is measured, but not what: "power" can also be a sprint or 5 minutes. */
const UNIT_ONLY_METRIC = /^(kg|((power[ _]?)?\(?(w|watts)\)?)|power)$/i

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

/** The goal's current value: the profile's for a goal that follows it, else the stored one. */
export function resolveGoalCurrentValue(
  goal: GoalLike & { currentValue: number | null },
  profile: { weight?: number | null; ftp?: number | null }
): number | null {
  const liveMetric = getGoalLiveMetric(goal)
  return (liveMetric && profile[liveMetric]) || goal.currentValue
}
