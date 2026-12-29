type NutritionLike = {
  caloriesGoal?: number | null
  carbsGoal?: number | null
  proteinGoal?: number | null
  fatGoal?: number | null
  fuelingPlan?: unknown
  isManualLock?: boolean | null
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * Whether the targets of a stored day come from a plan calculated now: it is not locked by hand and
 * has no plan with windows. The goals of an import alone know nothing of the workouts of the day.
 */
export const needsCalculatedPlan = (
  day: Pick<NutritionLike, 'fuelingPlan' | 'isManualLock'>
): boolean =>
  !day.isManualLock && !(day.fuelingPlan as { windows?: unknown[] } | null)?.windows?.length

/** The plan of a day, with the targets the athlete set by hand if the day is locked. */
export function withLockedTargets<T extends { dailyTotals?: any } | null | undefined>(
  plan: T,
  day: NutritionLike | null | undefined
): T {
  if (!plan || !day?.isManualLock) return plan
  const totals = plan.dailyTotals
  return {
    ...plan,
    dailyTotals: {
      ...totals,
      calories: day.caloriesGoal ?? totals?.calories,
      carbs: day.carbsGoal ?? totals?.carbs,
      protein: day.proteinGoal ?? totals?.protein,
      fat: day.fatGoal ?? totals?.fat
    }
  }
}

export function applyCanonicalNutritionTargets<T extends NutritionLike>(nutrition: T): T {
  const fuelingPlan =
    nutrition?.fuelingPlan && typeof nutrition.fuelingPlan === 'object'
      ? (nutrition.fuelingPlan as { dailyTotals?: Record<string, unknown> | null })
      : null
  const dailyTotals = fuelingPlan && withLockedTargets(fuelingPlan, nutrition).dailyTotals
  if (!dailyTotals) return nutrition

  return {
    ...nutrition,
    caloriesGoal: isFiniteNumber(dailyTotals.calories)
      ? dailyTotals.calories
      : (nutrition.caloriesGoal ?? null),
    carbsGoal: isFiniteNumber(dailyTotals.carbs)
      ? dailyTotals.carbs
      : (nutrition.carbsGoal ?? null),
    proteinGoal: isFiniteNumber(dailyTotals.protein)
      ? dailyTotals.protein
      : (nutrition.proteinGoal ?? null),
    fatGoal: isFiniteNumber(dailyTotals.fat) ? dailyTotals.fat : (nutrition.fatGoal ?? null)
  }
}

/** A day with the targets of this plan, as the nutrition page shows it. */
export function applyPlanTargets<T extends NutritionLike>(
  day: T,
  plan: unknown
): T & { fuelingPlan: unknown } {
  return applyCanonicalNutritionTargets({
    ...day,
    fuelingPlan: withLockedTargets(plan as any, day)
  })
}
