type Messages = Record<string, string>
type LocaleModule = { default: Record<string, Messages> }

// One dynamic import per language, so every visitor downloads only the language they use.
// At build time, `coach-i18n-fallback` merges any keys missing in a non-English locale from
// English directly into that locale's chunk so non-English visitors never fetch `en.ts`.
const LOADERS: Record<string, () => Promise<LocaleModule>> = {
  de: () => import('./de'),
  en: () => import('./en'),
  es: () => import('./es'),
  fr: () => import('./fr'),
  hu: () => import('./hu'),
  it: () => import('./it'),
  ja: () => import('./ja'),
  nl: () => import('./nl'),
  ru: () => import('./ru'),
  zh: () => import('./zh')
}

export const ALL_LOCALES = Object.keys(LOADERS)
export const LAZY_LOCALES = ALL_LOCALES.filter((locale) => locale !== 'en')
export { I18N_NAMESPACES } from './namespaces'

const loaded = new Map<string, Promise<Record<string, Messages>>>()

/**
 * All messages of a language as Tolgee static data (`{ 'de:common': {…} }`).
 * Resolves to an empty object for unsupported locales or if the file can't be loaded;
 * a failed load clears its cache entry so the next call tries again.
 */
export function loadLocaleMessages(locale: string): Promise<Record<string, Messages>> {
  const loader = Object.hasOwn(LOADERS, locale) ? LOADERS[locale] : undefined
  if (!loader) return Promise.resolve({})

  let messages = loaded.get(locale)
  if (!messages) {
    messages = loader().then(
      ({ default: files }) =>
        Object.fromEntries(
          Object.entries(files).map(([path, content]) => [
            `${locale}:${path.replace(/^.*\/|\.json$/g, '')}`,
            content
          ])
        ),
      (error) => {
        loaded.delete(locale)
        console.warn(`[i18n] Could not load the ${locale} messages`, error)
        return {}
      }
    )
    loaded.set(locale, messages)
  }
  return messages
}
