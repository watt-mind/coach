/**
 * Dashboard settings with an update. Each key is replaced as a whole, except that the fitness charts
 * are replaced one by one: a page only sends those that were changed on it.
 */
export function mergeDashboardSettings(
  current: Record<string, any> | null | undefined,
  update: Record<string, any>
): Record<string, any> {
  const merged = { ...current, ...update }
  if (update.fitnessCharts && current?.fitnessCharts) {
    merged.fitnessCharts = { ...current.fitnessCharts, ...update.fitnessCharts }
  }
  return merged
}
