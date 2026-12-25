export type TranslationDict = Record<string, unknown>

/**
 * Merges missing keys from `fallback` into `target` without overwriting translated keys.
 * Used at build time so each non-English locale bundle is self-contained without shipping
 * the full English bundle to non-English visitors.
 */
export function mergeTranslationFallback(
  fallback: TranslationDict,
  target?: TranslationDict | null
): TranslationDict {
  const result: TranslationDict = target ? { ...target } : {}

  for (const [key, fallbackValue] of Object.entries(fallback)) {
    const current = result[key]
    if (current === undefined) {
      result[key] =
        fallbackValue && typeof fallbackValue === 'object' && !Array.isArray(fallbackValue)
          ? mergeTranslationFallback(fallbackValue as TranslationDict, null)
          : fallbackValue
    } else if (
      current &&
      typeof current === 'object' &&
      !Array.isArray(current) &&
      fallbackValue &&
      typeof fallbackValue === 'object' &&
      !Array.isArray(fallbackValue)
    ) {
      result[key] = mergeTranslationFallback(
        fallbackValue as TranslationDict,
        current as TranslationDict
      )
    }
  }

  return result
}
