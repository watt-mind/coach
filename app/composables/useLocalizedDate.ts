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

  return { formatLocalizedDate }
}
