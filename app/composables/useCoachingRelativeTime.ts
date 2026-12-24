import { useTolgee } from '@tolgee/vue'
import { formatDistanceToNow } from 'date-fns'
import { dateLocaleFor } from '~/utils/date-locale'

/** The date-fns locale of the interface language, for `format(..., { locale: dateLocale() })`. */
export function useDateFnsLocale() {
  const tolgee = useTolgee(['language'])

  const dateLocale = () => dateLocaleFor(tolgee.value?.getLanguage())

  return { dateLocale }
}

/** "3 days ago" / "in 3 days" in the interface language. */
export function useCoachingRelativeTime() {
  const { dateLocale } = useDateFnsLocale()

  const formatRelative = (date: string | Date) => {
    const value = new Date(date)
    if (!date || Number.isNaN(value.getTime())) return ''
    return formatDistanceToNow(value, { addSuffix: true, locale: dateLocale() })
  }

  return { formatRelative }
}
