/**
 * Translations for stores and route middleware, where `useTranslate` can't be used:
 * it injects Tolgee from the current component. Texts are read in the current
 * language at call time, so this fits messages, not text that stays on screen.
 */
export function useAppTranslate(namespace: string) {
  const nuxtApp = useNuxtApp()

  const t = (key: string, params?: Record<string, string | number>): string =>
    nuxtApp.$tolgee.t({ key, ns: namespace, params })

  return { t }
}
