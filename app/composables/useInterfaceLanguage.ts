import { useTolgee } from '@tolgee/vue'
import { en } from '@nuxt/ui/locale'

const UI_LOCALE_KEY_MAP: Record<string, string> = {
  de: 'de',
  es: 'es',
  fr: 'fr',
  hu: 'hu',
  it: 'it',
  ja: 'ja',
  nl: 'nl',
  ru: 'ru',
  zh: 'zh_cn'
}

const SUPPORTED_UI_LOCALES = new Set(['en', ...Object.keys(UI_LOCALE_KEY_MAP)])
const loadedUiLocales = shallowRef<Record<string, typeof en>>({ en })
const pendingUiLocales = new Map<string, Promise<typeof en>>()

/** Loads the Nuxt UI locale pack on demand so English visitors only bundle `en`. */
export async function loadUiLocale(language?: string | null): Promise<typeof en> {
  if (!language || language === 'en') return en
  if (loadedUiLocales.value[language]) return loadedUiLocales.value[language]!

  const exportKey = UI_LOCALE_KEY_MAP[language]
  if (!exportKey) return en

  let promise = pendingUiLocales.get(language)
  if (!promise) {
    promise = import('@nuxt/ui/locale')
      .then((mod) => {
        const locale = (mod as Record<string, typeof en>)[exportKey] ?? en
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
