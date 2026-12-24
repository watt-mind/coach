interface AnalyticsTimeRange {
  type?: string
  value?: string
  startDate?: string
  endDate?: string
}

/** Turn a widget's time range into start and end timestamps. */
export function resolveAnalyticsTimeRange(
  timeRange: AnalyticsTimeRange | null | undefined,
  now: Date = new Date()
): { startDate?: string; endDate?: string } {
  // Charts saved by older versions of the builder store year to date as a rolling range
  if (timeRange?.type === 'ytd' || timeRange?.value === 'ytd') {
    return {
      startDate: new Date(now.getFullYear(), 0, 1).toISOString(),
      endDate: now.toISOString()
    }
  }

  if (timeRange?.type === 'rolling') {
    const start = new Date(now)
    start.setDate(now.getDate() - (parseInt(timeRange.value || '', 10) || 30))
    return { startDate: start.toISOString(), endDate: now.toISOString() }
  }

  return { startDate: timeRange?.startDate, endDate: timeRange?.endDate }
}
