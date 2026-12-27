import { useTranslate } from '@tolgee/vue'
import { findServerMessage } from '../../shared/server-messages'
import { currentDateLocale } from '~/utils/date-locale'

type Translate = (key: string, params?: Record<string, string>) => string
type FormatDate = (date: string, options: Intl.DateTimeFormatOptions) => string

function notificationText(t: Translate, formatDate: FormatDate) {
  return (text: string) => {
    const match = findServerMessage(text)
    if (!match) return text

    const params = { ...match.params }
    if (params.weekday && /^\d{4}-\d{2}-\d{2}$/.test(params.date ?? '')) {
      params.weekday = formatDate(params.date!, { weekday: 'long', timeZone: 'UTC' })
      params.date = formatDate(params.date!, { month: 'long', day: 'numeric', timeZone: 'UTC' })
    }
    const translated = t(match.code, params)
    // Before the texts are loaded, the key comes back
    return translated === match.code ? text : translated
  }
}

/**
 * The title or text of a stored notification in the reader's language; other texts as they came.
 * A day that the server wrote as "{weekday} ({date})" is written as the reader writes it.
 */
export function useNotificationText() {
  const { t } = useTranslate('server-errors')
  const { formatLocalizedDate } = useLocalizedDate()
  return notificationText((key, params) => t.value(key, params), formatLocalizedDate)
}

/** The same for code that runs outside a component's setup, such as the live updates. */
export function useAppNotificationText() {
  return notificationText(useAppTranslate('server-errors').t, (date, options) =>
    new Date(date).toLocaleDateString(currentDateLocale().code, options)
  )
}
