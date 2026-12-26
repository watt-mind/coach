import { useTolgee } from '@tolgee/vue'
import en from '@nuxt/ui/runtime/locale/en.js'

const UI_LOCALE_LOADERS: Record<string, () => Promise<{ default: typeof en }>> = {
  de: () => import('@nuxt/ui/runtime/locale/de.js'),
  es: () => import('@nuxt/ui/runtime/locale/es.js'),
  fr: () => import('@nuxt/ui/runtime/locale/fr.js'),
  hu: () => import('@nuxt/ui/runtime/locale/hu.js'),
  it: () => import('@nuxt/ui/runtime/locale/it.js'),
  ja: () => import('@nuxt/ui/runtime/locale/ja.js'),
  nl: () => import('@nuxt/ui/runtime/locale/nl.js'),
  ru: () => import('@nuxt/ui/runtime/locale/ru.js'),
  zh: () => import('@nuxt/ui/runtime/locale/zh_cn.js')
}

const SUPPORTED_UI_LOCALES = new Set(['en', ...Object.keys(UI_LOCALE_LOADERS)])
const loadedUiLocales = shallowRef<Record<string, typeof en>>({ en })
const pendingUiLocales = new Map<string, Promise<typeof en>>()

/** Loads the Nuxt UI locale pack on demand so visitors only bundle their active language. */
export async function loadUiLocale(language?: string | null): Promise<typeof en> {
  if (!language || language === 'en') return en
  if (loadedUiLocales.value[language]) return loadedUiLocales.value[language]!

  const loadLocale = UI_LOCALE_LOADERS[language]
  if (!loadLocale) return en

  let promise = pendingUiLocales.get(language)
  if (!promise) {
    promise = loadLocale()
      .then((mod) => {
        const locale = mod.default ?? en
        loadedUiLocales.value = { ...loadedUiLocales.value, [language]: locale }
        return locale
      })
      .catch(() => {
        pendingUiLocales.delete(language)
        return en
      })
    pendingUiLocales.set(language, promise)
  }
  return promise
}

/**
 * The language of the interface, for screen readers, hyphenation and the words that the
 * components of Nuxt UI bring themselves ("Close", "Next page").
 */
export function useInterfaceLanguage() {
  const tolgee = useTolgee(['language'])
  const language = computed(() => {
    const current = tolgee.value.getLanguage() ?? 'en'
    return SUPPORTED_UI_LOCALES.has(current) ? current : 'en'
  })
  const uiLocale = computed(() => loadedUiLocales.value[language.value] ?? en)
  return { language, uiLocale }
}
