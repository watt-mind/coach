import { useTranslate } from '@tolgee/vue'
import { findServerMessage } from '../../shared/server-messages'

/**
 * The title or text of a stored notification in the reader's language; other texts as they came.
 * A day that the server wrote as "{weekday} ({date})" is written as the reader writes it.
 */
export function useNotificationText() {
  const { t } = useTranslate('server-errors')
  const { formatLocalizedDate } = useLocalizedDate()

  return (text: string) => {
    const match = findServerMessage(text)
    if (!match) return text

    const params = { ...match.params }
    if (params.weekday && /^\d{4}-\d{2}-\d{2}$/.test(params.date ?? '')) {
      params.weekday = formatLocalizedDate(params.date!, { weekday: 'long', timeZone: 'UTC' })
      params.date = formatLocalizedDate(params.date!, {
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC'
      })
    }
    return t.value(match.code, params)
  }
}
