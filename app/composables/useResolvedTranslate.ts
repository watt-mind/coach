import { useTranslate } from '@tolgee/vue'
import { resolveTranslation } from './resolveTranslation'

export function useResolvedTranslate(namespace: string) {
  const { t } = useTranslate(namespace)

  function tr(key: string, fallback: string, params?: Record<string, string | number>) {
    return resolveTranslation(t.value, 'useResolvedTranslate', key, fallback, params)
  }

  return { t, tr }
}
