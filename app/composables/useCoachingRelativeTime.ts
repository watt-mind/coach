import { useTolgee } from '@tolgee/vue'
import { formatDistanceToNow } from 'date-fns'
import { de, enUS, es, fr, hu, it, ja, nl, ru, zhCN } from 'date-fns/locale'

const DATE_LOCALES = { de, en: enUS, es, fr, hu, it, ja, nl, ru, zh: zhCN }

/** "3 days ago" / "in 3 days" in the interface language. */
export function useCoachingRelativeTime() {
  const tolgee = useTolgee(['language'])

  const formatRelative = (date: string | Date) => {
    const value = new Date(date)
    if (!date || Number.isNaN(value.getTime())) return ''
    const language = tolgee.value?.getLanguage() as keyof typeof DATE_LOCALES | undefined
    return formatDistanceToNow(value, {
      addSuffix: true,
      locale: (language && DATE_LOCALES[language]) || enUS
    })
  }

  return { formatRelative }
}
