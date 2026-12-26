import { Tolgee, LanguageDetector, LanguageStorage } from '@tolgee/web'
import { FormatIcu } from '@tolgee/format-icu'
import { VueTolgee } from '@tolgee/vue'

import { ALL_LOCALES, I18N_NAMESPACES, loadLocaleMessages } from '../locale-messages'
import { loadDateLocale, setDateLanguageSource } from '~/utils/date-locale'
import { loadUiLocale } from '~/composables/useInterfaceLanguage'
import { setActiveNuxtApp } from '~/utils/nuxt-app-ref'

import {
  AI_LANGUAGE_TO_UI_LOCALE,
  detectBrowserUiLocale,
  isDefaultLanguagePreference,
  LOCALE_COOKIE_NAME,
  normalizeUiLocale,
  parseAcceptLanguageHeader,
  type UiLocale
} from '#shared/ui-locale'
import { splitLocalePath } from '#shared/public-locale'

const LANGUAGE_MAP: Record<string, string> = {
  ...AI_LANGUAGE_TO_UI_LOCALE,
  Portuguese: 'pt',
  Danish: 'da',
  Norwegian: 'no',
  Swedish: 'sv',
  Finnish: 'fi',
  Polish: 'pl',
  Turkish: 'tr',
  Romanian: 'ro',
  Slovak: 'sk',
  Czech: 'cs',
  Greek: 'el',
  Bulgarian: 'bg',
  Croatian: 'hr',
  Slovenian: 'sl',
  Estonian: 'et',
  Latvian: 'lv',
  Lithuanian: 'lt',
  Korean: 'ko'
}

/** Loads a language's messages, date-fns locale, and Nuxt UI locale together. */
async function loadLanguageBundle(locale: string) {
  const [messages] = await Promise.all([
    loadLocaleMessages(locale),
    loadDateLocale(locale),
    loadUiLocale(locale)
  ])
  return messages
}

/** Lets Tolgee wait for the messages of the current page before it switches language. */
function lazyMessages() {
  return Object.fromEntries(
    ALL_LOCALES.flatMap((locale) =>
      I18N_NAMESPACES.map((ns) => {
        const key = `${locale}:${ns}`
        // English instead of raw keys when the file of a language can't be loaded
        return [
          key,
          async () =>
            (await loadLanguageBundle(locale))[key] ?? (await loadLanguageBundle('en'))[key] ?? {}
        ]
      })
    )
  )
}

export default defineNuxtPlugin(async (nuxtApp) => {
  if (import.meta.client) {
    setActiveNuxtApp(nuxtApp as any)
  }

  const builder = Tolgee().use(FormatIcu())

  // LanguageDetector and LanguageStorage use localStorage/navigator — browser only.
  if (import.meta.client) {
    builder.use(LanguageDetector()).use(LanguageStorage())
  }

  // Determine initial language:
  // ?lang= > language prefix of a public page (/de/pricing) > cookie > explicit user preference > browser > default session/en
  const localeCookie = useCookie(LOCALE_COOKIE_NAME, { maxAge: 60 * 60 * 24 * 365 })
  const { data: session } = useAuth()
  const route = useRoute()
  const langFromAddress = normalizeUiLocale(route.query.lang) ?? splitLocalePath(route.path).locale
  const sessionUser = session.value?.user as
    { uiLanguage?: string | null; language?: string | null } | undefined
  const sessionUiLang = normalizeUiLocale(sessionUser?.uiLanguage)
  const mappedSessionLanguage = sessionUser?.language
    ? normalizeUiLocale(LANGUAGE_MAP[sessionUser.language])
    : undefined
  const sessionHasExplicitLanguage =
    !!sessionUser && !isDefaultLanguagePreference(sessionUser.uiLanguage, sessionUser.language)
  const detectedLocale = useState<UiLocale | null>('tolgee-detected-ui-locale', () => {
    if (import.meta.server) {
      return parseAcceptLanguageHeader(useRequestHeader('accept-language'))
    }

    return detectBrowserUiLocale(
      navigator.languages?.length ? navigator.languages : navigator.language
    )
  })

  let initialLanguage = 'en'

  if (langFromAddress) {
    initialLanguage = langFromAddress
    localeCookie.value = langFromAddress
  } else if (normalizeUiLocale(localeCookie.value)) {
    initialLanguage = localeCookie.value as string
  } else if (sessionHasExplicitLanguage && sessionUiLang) {
    initialLanguage = sessionUiLang
  } else if (sessionHasExplicitLanguage && mappedSessionLanguage) {
    initialLanguage = mappedSessionLanguage
  } else if (detectedLocale.value) {
    initialLanguage = detectedLocale.value
    localeCookie.value = detectedLocale.value
  } else if (sessionUiLang) {
    initialLanguage = sessionUiLang
  }

  // Loaded before the first render, so server and client render the same language
  // and each visitor downloads only their own locale chunk (missing keys are filled
  // from English at build time).
  let initialMessages = await loadLanguageBundle(initialLanguage)
  if (Object.keys(initialMessages).length === 0 && initialLanguage !== 'en') {
    initialLanguage = 'en'
    initialMessages = await loadLanguageBundle('en')
  }

  // Nuxt resolves rendered modules through its client manifest, ignoring missing entries.
  // Append this after the page dependencies so its download follows the entry and page code.
  const context = nuxtApp.ssrContext
  if (context) {
    nuxtApp.hook('app:rendered', () => {
      context.modules?.add(`locale-messages/${initialLanguage}.ts`)
    })
  }

  const tolgee = builder.init({
    language: initialLanguage,
    staticData: {
      ...lazyMessages(),
      ...initialMessages
    }
  })

  if (import.meta.client) {
    // Reactive, so that dates and numbers on screen follow a change of language.
    const language = shallowRef(tolgee.getLanguage())
    tolgee.on('language', () => (language.value = tolgee.getLanguage()))
    setDateLanguageSource(() => language.value)

    // A switch waits only for the messages in use; add the rest too, so pages opened later
    // don't show raw keys.
    tolgee.on('pendingLanguage', ({ value: locale }) => {
      void loadLanguageBundle(locale).then((messages) => {
        if (Object.keys(messages).length > 0) tolgee.addStaticData(messages)
      })
    })

    // Only once hydration has finished: running Tolgee or applying the profile
    // language earlier changes translations under the server-rendered markup.
    // `app:mounted` is too early, because the layout is async and hydrates later.
    onNuxtReady(() => {
      void tolgee.run().then(() => {
        // Re-apply after run() in case LanguageStorage restored a previous locale
        if (langFromAddress && tolgee.getLanguage() !== langFromAddress) {
          void tolgee.changeLanguage(langFromAddress)
        }

        // Keep the cookie aligned with Tolgee when the user has not chosen explicitly yet.
        const resolvedLocale = normalizeUiLocale(tolgee.getLanguage())
        if (
          resolvedLocale &&
          localeCookie.value !== resolvedLocale &&
          !sessionHasExplicitLanguage
        ) {
          localeCookie.value = resolvedLocale
        }

        // Strip ?lang= so the URL stays clean after the preference is stored
        if (langFromAddress && route.query.lang != null) {
          const query = { ...route.query }
          delete query.lang
          void navigateTo({ path: route.path, query, hash: route.hash }, { replace: true })
        }
      })

      // Watch for user language preference changes
      const userStore = useUserStore()
      const coaching = useCoachingStore()
      const impersonation = useCookie<{ impersonatedUserId?: string }>('auth.impersonation_meta', {
        readonly: true
      })
      // Skip the first sync when ?lang= already chose the locale for this visit
      let skipUserLangSync = Boolean(langFromAddress)

      watch(
        [
          () => userStore.user?.uiLanguage,
          () => userStore.profile?.uiLanguage,
          () => userStore.user?.language,
          () => userStore.profile?.language
        ],
        ([userUiLang, profileUiLang, userLang, profileLang]) => {
          if (coaching.isCoachingMode || impersonation.value?.impersonatedUserId) return
          if (skipUserLangSync) {
            skipUserLangSync = false
            return
          }

          const resolvedUiLang = profileUiLang || userUiLang
          const resolvedAiLang = profileLang || userLang

          // Keep a detected browser/cookie locale until the profile stores a real preference.
          if (isDefaultLanguagePreference(resolvedUiLang, resolvedAiLang)) {
            const activeLocale =
              normalizeUiLocale(tolgee.getLanguage()) ?? normalizeUiLocale(localeCookie.value)
            if (activeLocale && activeLocale !== 'en') {
              return
            }
          }

          let newIsoCode: string | null = normalizeUiLocale(resolvedUiLang)
          if (!newIsoCode) {
            if (resolvedAiLang) {
              newIsoCode = normalizeUiLocale(LANGUAGE_MAP[resolvedAiLang])
            }
          }

          if (newIsoCode) {
            // Update Cookie for SSR
            if (localeCookie.value !== newIsoCode) {
              localeCookie.value = newIsoCode
            }
            // Update Tolgee Instance
            if (tolgee.getLanguage() !== newIsoCode) {
              void tolgee.changeLanguage(newIsoCode)
            }
          }
        },
        { immediate: true }
      )
    })
  }

  nuxtApp.vueApp.use(VueTolgee, { tolgee, enableSSR: true })

  return {
    provide: {
      tolgee
    }
  }
})
