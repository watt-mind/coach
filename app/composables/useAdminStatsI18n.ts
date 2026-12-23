import { useTranslate } from '@tolgee/vue'
import { resolveTranslation } from './resolveTranslation'

export function useAdminStatsI18n() {
  const { t } = useTranslate('admin-stats')

  const tr = (key: string, fallback: string, params?: Record<string, string | number>) =>
    resolveTranslation(t?.value, 'useAdminStatsI18n', key, fallback, params)

  return { tr }
}
