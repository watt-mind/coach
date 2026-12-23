import { useTranslate } from '@tolgee/vue'
import { resolveTranslation } from './resolveTranslation'

export function useCoachingI18n() {
  const { t } = useTranslate('coaching')

  const tr = (key: string, fallback: string, params?: Record<string, string | number>) =>
    resolveTranslation(t?.value, 'useCoachingI18n', key, fallback, params)

  return { tr }
}
