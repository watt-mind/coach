const CHART_GROUPS = ['fitnessCharts', 'nutritionCharts'] as const

/**
 * Dashboard settings with an update. Each key is replaced as a whole, except that the fitness and
 * nutrition charts are replaced one by one: a page only sends those that were changed on it.
 */
export function mergeDashboardSettings(
  current: Record<string, any> | null | undefined,
  update: Record<string, any>
): Record<string, any> {
  const merged = { ...current, ...update }
  for (const group of CHART_GROUPS) {
    if (update[group] && current?.[group]) merged[group] = { ...current[group], ...update[group] }
  }
  return merged
}
