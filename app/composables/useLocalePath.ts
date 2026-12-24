import { useTolgee } from '@tolgee/vue'
import { publicPathForLocale } from '#shared/public-locale'

/** Links to public pages in the language on screen: `localePath('/pricing')` is `/de/pricing`. */
export function useLocalePath() {
  const tolgee = useTolgee(['language'])
  return (path: string, hash = '') =>
    publicPathForLocale(path, tolgee.value.getLanguage() || 'en') + hash
}
