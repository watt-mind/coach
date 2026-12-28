type TargetDay = {
  caloriesGoal?: number | null
  proteinGoal?: number | null
  carbsGoal?: number | null
  fatGoal?: number | null
  waterMl?: number | null
  fuelingPlan?: unknown
}

const GOALS = ['caloriesGoal', 'proteinGoal', 'carbsGoal', 'fatGoal'] as const

const fluidOf = (day: TargetDay) =>
  (day.fuelingPlan as { dailyTotals?: { fluid?: number | null } } | null)?.dailyTotals?.fluid

/**
 * Whether targets that an analysis of the day has judged by are different now. One that was not
 * known then was not judged by, and the fluid target only counts for a day with logged water. Some
 * goals are stored as whole numbers, so less than 1 is only rounding.
 */
export function hasChangedTargets(before: TargetDay, after: TargetDay): boolean {
  const isChanged = (from?: number | null, to?: number | null) =>
    from != null && (to == null || Math.abs(from - to) >= 1)
  return (
    GOALS.some((goal) => isChanged(before[goal], after[goal])) ||
    ((before.waterMl ?? 0) > 0 && isChanged(fluidOf(before), fluidOf(after)))
  )
}
