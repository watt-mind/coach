import { useTranslate } from '@tolgee/vue'

export function useCoachingI18n() {
  const { t } = useTranslate('coaching')

  const interpolate = (template: string, params?: Record<string, string | number>) => {
    let result = template
    for (const [name, value] of Object.entries(params ?? {})) {
      result = result.replace(`{${name}}`, String(value))
    }
    return result
  }

  const tr = (key: string, fallback: string, params?: Record<string, string | number>) => {
    if (!t?.value || typeof t.value !== 'function') return interpolate(fallback, params)
    // ICU placeholders need their values at lookup time, or Tolgee returns "invalid".
    const translated = t.value(key, params)
    return translated === key ? interpolate(fallback, params) : translated
  }

  return { tr }
}
