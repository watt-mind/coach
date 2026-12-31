import type { Locale } from 'date-fns'
import { enUS } from 'date-fns/locale/en-US'

const DATE_LOCALE_LOADERS: Record<string, () => Promise<Locale>> = {
  de: () => import('date-fns/locale/de').then((m) => m.de),
  es: () => import('date-fns/locale/es').then((m) => m.es),
  fr: () => import('date-fns/locale/fr').then((m) => m.fr),
  hu: () => import('date-fns/locale/hu').then((m) => m.hu),
  it: () => import('date-fns/locale/it').then((m) => m.it),
  ja: () => import('date-fns/locale/ja').then((m) => m.ja),
  nl: () => import('date-fns/locale/nl').then((m) => m.nl),
  ru: () => import('date-fns/locale/ru').then((m) => m.ru),
  zh: () => import('date-fns/locale/zh-CN').then((m) => m.zhCN)
}

const LOADED_DATE_LOCALES: Record<string, Locale> = {
  en: enUS
}

const pendingDateLocales = new Map<string, Promise<Locale>>()

/** Loads the `date-fns` locale chunk for a language once and caches it for synchronous lookup. */
export async function loadDateLocale(language?: string | null): Promise<Locale> {
  if (!language || language === 'en') return enUS
  if (LOADED_DATE_LOCALES[language]) return LOADED_DATE_LOCALES[language]!

  const loader = Object.hasOwn(DATE_LOCALE_LOADERS, language)
    ? DATE_LOCALE_LOADERS[language]
    : undefined
  if (!loader) return enUS

  let promise = pendingDateLocales.get(language)
  if (!promise) {
    promise = loader()
      .then((locale) => {
        LOADED_DATE_LOCALES[language] = locale
        return locale
      })
      .catch(() => {
        pendingDateLocales.delete(language)
        return enUS
      })
    pendingDateLocales.set(language, promise)
  }
  return promise
}

/** The date-fns locale of an interface language, English when not yet loaded or unsupported. */
export const dateLocaleFor = (language?: string | null): Locale =>
  (language && LOADED_DATE_LOCALES[language]) || enUS

let clientLanguage: (() => string | undefined) | null = null

/** Called once in the browser by the Tolgee plugin, so date helpers outside setup know the language. */
export const setDateLanguageSource = (source: () => string | undefined) => {
  clientLanguage = source
}

/** The current interface language. Undefined before the Tolgee plugin has started. */
export const currentLanguage = () => clientLanguage?.()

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
  if (pattern.startsWith('EEE, ')) {
    const date = localizedPattern(pattern.slice(5), locale)
    return ['ja', 'zh-CN', 'hu'].includes(locale.code) ? date + ' (EEE)' : 'EEE, ' + date
  }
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
