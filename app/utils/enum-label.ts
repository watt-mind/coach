/** Readable text for a stored value that has no translation: `IN_PROGRESS` becomes `In progress`. */
export function enumLabel(value: string | null | undefined): string {
  if (!value) return ''
  const words = value.replaceAll('_', ' ').toLowerCase()
  return upperFirst(words)
}

/** Capitalizes only the first letter; the rest stays as written. */
export function upperFirst(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/** Label of a recommendation metric. The AI writes these, so "HRV" or "Zone 2 Time" keep their case. */
export function metricLabel(value: string | null | undefined): string {
  return upperFirst((value ?? '').replaceAll('_', ' '))
}

/** Chart types are camelCase: "stackedBar" reads "Stacked bar". MMP is an abbreviation. */
export function chartTypeLabel(value: string | null | undefined): string {
  if (value === 'mmp') return 'MMP'
  return enumLabel(value?.replace(/([a-z])([A-Z])/g, '$1 $2'))
}

/** Turn a stored activity type such as `VirtualRide` into words: `Virtual Ride`. */
export const formatActivityType = (type?: string | null) =>
  (type || '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
