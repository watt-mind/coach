import { useTolgee } from '@tolgee/vue'

/**
 * Formats dates with weekday and month names in the interface language.
 * Pass `timeZone: 'UTC'` for calendar dates stored at UTC midnight.
 */
export function useLocalizedDate() {
  const tolgee = useTolgee(['language'])

  const formatLocalizedDate = (date: string | Date, options: Intl.DateTimeFormatOptions) => {
    const value = new Date(date)
    if (Number.isNaN(value.getTime())) return ''
    return new Intl.DateTimeFormat(tolgee.value?.getLanguage() || 'en', options).format(value)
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
    return new Intl.DateTimeFormat(tolgee.value?.getLanguage() || 'en', options).formatRange(
      first,
      last
    )
  }

  return { formatLocalizedDate, formatLocalizedDateRange }
}
