import { useTranslate } from '@tolgee/vue'

const QUOTA_WINDOW_KEYS: Record<string, string> = {
  day: 'window_day',
  '1 day': 'window_1_day',
  '4 hours': 'window_4_hours',
  '24 hours': 'window_24_hours',
  '7 days': 'window_7_days',
  '30 days': 'window_30_days'
}

/** Shown length of a quota window as the API names it, such as `4 hours`. */
export function useQuotaWindow() {
  const { t } = useTranslate('quotas')

  const formatQuotaWindow = (window: string) => {
    const key = QUOTA_WINDOW_KEYS[window]
    return key ? t.value(key) : window
  }

  return { formatQuotaWindow }
}
