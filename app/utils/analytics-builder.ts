interface BuilderState {
  name: string
  source: string
  type: string
  timeRange: { type: string; value?: string; startDate?: string; endDate?: string }
  grouping: string
  metrics: Array<{ field: string; aggregation: string }>
  scope: Record<string, unknown>
}

const metricsKey = (metrics: any[] | undefined) =>
  JSON.stringify((metrics ?? []).map(({ field, aggregation }) => [field, aggregation]))

/**
 * The config of the builder's chart. What the builder has no control for, such as filters, stays as
 * saved, unless the change it depends on makes it wrong.
 */
export function buildWidgetConfig(saved: Record<string, any> | null, state: BuilderState) {
  const { value } = state.timeRange
  const config: Record<string, any> = {
    ...saved,
    ...state,
    // A fixed range has no entry in the select; it stays until another one is chosen
    timeRange: value ? { type: value === 'ytd' ? 'ytd' : 'rolling', value } : state.timeRange
  }
  if (!saved) return config

  if ((saved.source || 'workouts') !== state.source) delete config.filters
  if ((saved.type || 'line') !== state.type) {
    delete config.visualType
    delete config.styling
  }
  if (metricsKey(saved.metrics) !== metricsKey(state.metrics)) delete config.units
  return config
}
