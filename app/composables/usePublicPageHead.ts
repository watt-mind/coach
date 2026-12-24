import { useTolgee } from '@tolgee/vue'
import {
  isLocalizedPublicPath,
  publicPathAlternates,
  publicPathForLocale,
  splitLocalePath
} from '#shared/public-locale'

/**
 * Canonical address, preview picture and language versions of the public page on screen, and a language that
 * follows the address when somebody goes back and forth between two versions.
 * Pages without language versions set their own canonical link.
 */
export function usePublicPageHead() {
  const route = useRoute()
  const tolgee = useTolgee(['language'])
  const config = useRuntimeConfig()
  const requestUrl = useRequestURL()
  const origin = String(config.public.siteUrl || requestUrl.origin).replace(/\/$/, '')

  const page = computed(() => splitLocalePath(route.path))

  useHead({
    link: () => {
      const { path } = page.value
      if (!isLocalizedPublicPath(path)) return []
      const language = tolgee.value.getLanguage() || 'en'
      return [
        { rel: 'canonical', href: origin + publicPathForLocale(path, language) },
        ...publicPathAlternates(path).map((alternate) => ({
          rel: 'alternate' as const,
          hreflang: alternate.hreflang,
          href: origin + alternate.path
        }))
      ]
    }
  })

  // Link previews need the whole address. Pages with a picture of their own replace it.
  useSeoMeta({
    ogImage: `${origin}/images/og-image.png`,
    twitterImage: `${origin}/images/og-image.png`,
    twitterCard: 'summary_large_image'
  })

  watch(
    () => page.value.locale,
    (locale) => {
      if (locale && locale !== tolgee.value.getLanguage()) void tolgee.value.changeLanguage(locale)
    }
  )
}
