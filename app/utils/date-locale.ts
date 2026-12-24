import type { Locale } from 'date-fns'
import { de, enUS, es, fr, hu, it, ja, nl, ru, zhCN } from 'date-fns/locale'

const DATE_LOCALES: Record<string, Locale> = {
  de,
  en: enUS,
  es,
  fr,
  hu,
  it,
  ja,
  nl,
  ru,
  zh: zhCN
}

/** The date-fns locale of an interface language, English when there is none. */
export const dateLocaleFor = (language?: string | null): Locale =>
  (language && DATE_LOCALES[language]) || enUS

let clientLanguage: (() => string | undefined) | null = null

/** Called once in the browser by the Tolgee plugin, so date helpers outside setup know the language. */
export const setDateLanguageSource = (source: () => string | undefined) => {
  clientLanguage = source
}

/** The date-fns locale of the current interface language. */
export const currentDateLocale = (): Locale => {
  if (clientLanguage) return dateLocaleFor(clientLanguage())
  // The server renders many users at once, so it reads the language of the current request.
  const app = typeof tryUseNuxtApp === 'function' ? tryUseNuxtApp() : null
  return dateLocaleFor((app as any)?.$tolgee?.getLanguage?.())
}

/**
 * The English patterns used across the app put the month first. These are the same dates in the
 * order each language uses; in English they give the same text as before.
 */
const LOCALIZED_PATTERNS: Record<string, string> = {
  'MMM d, yyyy': 'PP',
  'MMM d, yyyy h:mm a': 'PP p',
  'MMMM d, yyyy': 'PPP'
}
const DAY_FIRST = new Set(['de', 'es', 'fr', 'it', 'nl', 'ru'])

export const localizedPattern = (pattern: string, locale: Locale): string => {
  if (locale.code.startsWith('en')) return pattern
  if (LOCALIZED_PATTERNS[pattern]) return LOCALIZED_PATTERNS[pattern]
  if (pattern.startsWith('MMM d') && !pattern.includes('y')) {
    const day = locale.code.startsWith('de')
      ? 'd. MMM'
      : DAY_FIRST.has(locale.code)
        ? 'd MMM'
        : locale.code === 'hu'
          ? 'MMM d.'
          : 'MMMdo'
    return pattern.replace('MMM d', day).replace('h:mm a', 'p')
  }
  return pattern.replace('h:mm a', 'p')
}
