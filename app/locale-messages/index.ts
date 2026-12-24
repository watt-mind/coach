type Messages = Record<string, string>
type LocaleModule = { default: Record<string, Messages> }

// One dynamic import per language, so a visitor downloads only the language they use.
// English isn't listed: it is the fallback and always part of the app.
const LOADERS: Record<string, () => Promise<LocaleModule>> = {
  de: () => import('./de'),
  es: () => import('./es'),
  fr: () => import('./fr'),
  hu: () => import('./hu'),
  it: () => import('./it'),
  ja: () => import('./ja'),
  nl: () => import('./nl'),
  ru: () => import('./ru'),
  zh: () => import('./zh')
}

export const LAZY_LOCALES = Object.keys(LOADERS)

const loaded = new Map<string, Promise<Record<string, Messages>>>()

/**
 * All messages of a language as Tolgee static data (`{ 'de:common': {…} }`).
 * Resolves to an empty object, so English is shown, if the file can't be loaded;
 * the next call tries again.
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
