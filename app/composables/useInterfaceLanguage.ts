import { useTolgee } from '@tolgee/vue'
import { de, en, es, fr, hu, it, ja, nl, ru, zh_cn } from '@nuxt/ui/locale'

const UI_LOCALES: Record<string, typeof en> = { de, en, es, fr, hu, it, ja, nl, ru, zh: zh_cn }

/**
 * The language of the interface, for screen readers, hyphenation and the words that the
 * components of Nuxt UI bring themselves ("Close", "Next page").
 */
export function useInterfaceLanguage() {
  const tolgee = useTolgee(['language'])
  const language = computed(() => {
    const current = tolgee.value.getLanguage() ?? 'en'
    return current in UI_LOCALES ? current : 'en'
  })
  const uiLocale = computed(() => UI_LOCALES[language.value] ?? en)
  return { language, uiLocale }
}
