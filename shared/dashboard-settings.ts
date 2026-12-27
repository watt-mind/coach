export const CHART_GROUPS = [
  'fitnessCharts',
  'nutritionCharts',
  'workoutCharts',
  'performanceCharts'
]

/** Groups of which a page sends only the changed fields of a chart. */
export const FIELD_CHART_GROUPS = ['workoutCharts', 'performanceCharts']

/**
 * Dashboard settings with an update. Each key is replaced as a whole, except that charts are
 * replaced one by one, and the workout and performance charts field by field: a page only sends
 * what was changed on it.
 */
export function mergeDashboardSettings(
  current: Record<string, any> | null | undefined,
  update: Record<string, any>
): Record<string, any> {
  const merged = { ...current, ...update }
  for (const group of CHART_GROUPS) {
    if (!update[group] || !current?.[group]) continue
    merged[group] = { ...current[group], ...update[group] }
    if (!FIELD_CHART_GROUPS.includes(group)) continue
    for (const [chart, fields] of Object.entries(update[group])) {
      merged[group][chart] = { ...current[group][chart], ...(fields as object) }
    }
  }
  return merged
}
