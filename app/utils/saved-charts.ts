import { createRepeatable } from './repeatable-create'

/** A saved chart as an entry of the chart library. */
export function toLibraryWidget(widget: any) {
  const config = widget.config || {}
  return {
    ...config,
    id: widget.id,
    name: widget.name,
    description: widget.description || 'Custom visualization',
    isCustom: true,
    category: 'custom' as const,
    audience: 'both',
    visualType: config.visualType || config.type || 'line'
  }
}

/**
 * A dashboard keeps a copy of each chart. What the chart shows follows later edits of the saved
 * chart; its name, scope and time range stay those of the dashboard, and so does a chart type that
 * was chosen when it was pinned.
 */
export function withSavedDefinition(widget: any, savedWidgets: any[] | null | undefined) {
  const config = savedWidgets?.find((saved) => saved.id === widget.id)?.config
  if (!config?.metrics?.length) return widget

  const hasChosenType = widget.visualType && widget.visualType !== widget.type
  return {
    ...widget,
    source: config.source || widget.source,
    type: config.type || widget.type,
    visualType: hasChosenType
      ? widget.visualType
      : config.visualType || config.type || widget.visualType,
    grouping: config.grouping || widget.grouping,
    metrics: config.metrics
  }
}

export function createChartPinner() {
  const createDashboard = createRepeatable()
  const pin = createRepeatable()

  return async (name: string, config: Record<string, unknown>, scope = { target: 'self' }) => {
    const url = '/api/analytics/dashboards'
    const [first] = await $fetch<{ id: string }[]>(url, { timeout: 60_000 })
    const dashboard =
      first ??
      (await createDashboard(JSON.stringify(scope), (creationId) =>
        $fetch<{ id: string }>(url, {
          method: 'POST',
          timeout: 60_000,
          body: { creationId, name, layout: [], scope }
        })
      ))
    const id = dashboard.id
    return pin(JSON.stringify([id, config]), (instanceId) =>
      $fetch(url, {
        method: 'POST',
        timeout: 60_000,
        body: {
          id,
          addWidgets: [{ ...config, instanceId, scopeMode: 'override', timeRangeMode: 'override' }]
        }
      })
    )
  }
}
