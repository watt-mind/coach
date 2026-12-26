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
