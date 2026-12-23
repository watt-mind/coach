type Params = Record<string, string | number>

function interpolate(template: string, params?: Params) {
  let result = template
  for (const [name, value] of Object.entries(params ?? {})) {
    result = result.replace(`{${name}}`, String(value))
  }
  return result
}

// See useReportI18n: `import.meta.dev` is `false` under Vitest.
const meta = import.meta as unknown as { dev?: boolean; env?: { DEV?: boolean } }
const isDevWarnEnabled =
  Boolean(meta.dev) || Boolean(meta.env?.DEV) || process.env.NODE_ENV !== 'production'

/**
 * Translate `key`, using `fallback` only when the key does not exist. A translation
 * equal to its key, or an intentionally empty one, is returned as it is.
 */
export function resolveTranslation(
  t: unknown,
  source: string,
  key: string,
  fallback: string,
  params?: Params
): string {
  if (typeof t !== 'function') return interpolate(fallback, params)
  // Tolgee applies the default only when the lookup fails. The second probe tells a
  // missing key from an empty translation. ICU placeholders need their values here.
  const options = { ...params, noWrap: true }
  if (t(key, '', options) === '' && t(key, 'missing', options) === 'missing') {
    if (isDevWarnEnabled) {
      console.warn(`[${source}] missing translation for key "${key}" — using fallback.`)
    }
    return interpolate(fallback, params)
  }
  return t(key, params)
}
