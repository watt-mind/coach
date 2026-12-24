/** Durations in the interface language: "45 min", "1 hr 30 min" and, for a span, "6–9 hr". */
function unit(language: string, name: 'hour' | 'minute') {
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: name,
    unitDisplay: 'short',
    maximumFractionDigits: 1
  })
}

export function publicPlanDuration(language: string, seconds: number) {
  const minutes = Math.round((seconds || 0) / 60)
  const hours = Math.floor(minutes / 60)
  return [
    hours ? unit(language, 'hour').format(hours) : '',
    minutes % 60 || !hours ? unit(language, 'minute').format(minutes % 60) : ''
  ]
    .filter(Boolean)
    .join(' ')
}

/** The shortest and the longest of some weeks, in half hours. */
export function publicPlanHours(language: string, minutesPerWeek: number[]) {
  const hours = minutesPerWeek.filter((minutes) => minutes > 0).map((m) => Math.round(m / 30) / 2)
  if (!hours.length) return null
  const [min, max] = [Math.min(...hours), Math.max(...hours)]
  const format = unit(language, 'hour')
  return min === max ? format.format(min) : format.formatRange(min, max)
}
