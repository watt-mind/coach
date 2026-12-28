import { useTolgee } from '@tolgee/vue'

const formatters = new Map<string, Intl.DateTimeFormat>()
const MAX_FORMATTERS = 64

function dateFormatter(language: string, options: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify([
    language,
    Object.entries(options).sort(([a], [b]) => a.localeCompare(b))
  ])
  const cached = formatters.get(key)
  if (cached) return cached

  const formatter = new Intl.DateTimeFormat(language, options)
  if (formatters.size >= MAX_FORMATTERS) formatters.delete(formatters.keys().next().value!)
  formatters.set(key, formatter)
  return formatter
}

/**
 * Formats dates with weekday and month names in the interface language.
 * Pass `timeZone: 'UTC'` for calendar dates stored at UTC midnight.
 */
export function useLocalizedDate() {
  const tolgee = useTolgee(['language'])

  const formatLocalizedDate = (date: string | Date, options: Intl.DateTimeFormatOptions) => {
    const value = new Date(date)
    if (Number.isNaN(value.getTime())) return ''
    return dateFormatter(tolgee.value?.getLanguage() || 'en', options).format(value)
  }

  /** One date, or a range such as "May 1 – 3, 2026" when `end` is a later one. */
  const formatLocalizedDateRange = (
    start: string | Date,
    end: string | Date | null | undefined,
    options: Intl.DateTimeFormatOptions
  ) => {
    const first = new Date(start)
    const last = new Date(end || start)
    if (!(last > first)) return formatLocalizedDate(start, options)
    // Node and browsers can use different spaces around the range separator during hydration.
    return dateFormatter(tolgee.value?.getLanguage() || 'en', options)
      .formatRange(first, last)
      .replaceAll('\u2009', ' ')
  }

  return { formatLocalizedDate, formatLocalizedDateRange }
}
