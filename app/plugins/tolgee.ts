import { Tolgee, LanguageDetector, LanguageStorage } from '@tolgee/web'
import { FormatIcu } from '@tolgee/format-icu'
import { VueTolgee } from '@tolgee/vue'

import { LAZY_LOCALES, loadLocaleMessages } from '../locale-messages'
import { setDateLanguageSource } from '~/utils/date-locale'
import enCommon from '../i18n/en/common.json'
import enDashboard from '../i18n/en/dashboard.json'
import enActivities from '../i18n/en/activities.json'
import enLibrary from '../i18n/en/library.json'
import enPlannedWorkout from '../i18n/en/planned-workout.json'
import enWorkout from '../i18n/en/workout.json'
import enProfile from '../i18n/en/profile.json'
import enLanding from '../i18n/en/landing.json'
import enNutrition from '../i18n/en/nutrition.json'
import enArchitecture from '../i18n/en/architecture.json'
import enGoals from '../i18n/en/goals.json'
import enEvents from '../i18n/en/events.json'
import enPricing from '../i18n/en/pricing.json'
import enAuth from '../i18n/en/auth.json'
import enSupport from '../i18n/en/support.json'
import enChangelog from '../i18n/en/changelog.json'
import enPartners from '../i18n/en/partners.json'
import enWorksWith from '../i18n/en/works-with.json'
import enLegend from '../i18n/en/legend.json'
import enOnboarding from '../i18n/en/onboarding.json'
import enTestDynamic from '../i18n/en/test-dynamic.json'
import enWorkoutTooltips from '../i18n/en/workout-tooltips.json'
import enChat from '../i18n/en/chat.json'
import enPerformance from '../i18n/en/performance.json'
import enFitness from '../i18n/en/fitness.json'
import enSettings from '../i18n/en/settings.json'
import enIntegrations from '../i18n/en/integrations.json'
import enCookies from '../i18n/en/cookies.json'
import enCoaching from '../i18n/en/coaching.json'
import enReport from '../i18n/en/report.json'
import enAdminStats from '../i18n/en/admin-stats.json'
import enQuotas from '../i18n/en/quotas.json'
import enDeveloper from '../i18n/en/developer.json'
import enServerErrors from '../i18n/en/server-errors.json'

import enA11y from '../i18n/en/a11y.json'
import enPublicCoach from '../i18n/en/public-coach.json'
import enPlans from '../i18n/en/plans.json'
import enShare from '../i18n/en/share.json'
import enRecommendations from '../i18n/en/recommendations.json'
import enAnalytics from '../i18n/en/analytics.json'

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

const ENGLISH_MESSAGES = {
  'en:common': enCommon,
  'en:a11y': enA11y,
  'en:public-coach': enPublicCoach,
  'en:plans': enPlans,
  'en:share': enShare,
  'en:recommendations': enRecommendations,
  'en:analytics': enAnalytics,
  'en:dashboard': enDashboard,
  'en:activities': enActivities,
  'en:library': enLibrary,
  'en:planned-workout': enPlannedWorkout,
  'en:workout': enWorkout,
  'en:profile': enProfile,
  'en:landing': enLanding,
  'en:nutrition': enNutrition,
  'en:architecture': enArchitecture,
  'en:goals': enGoals,
  'en:events': enEvents,
  'en:pricing': enPricing,
  'en:auth': enAuth,
  'en:support': enSupport,
  'en:changelog': enChangelog,
  'en:partners': enPartners,
  'en:works-with': enWorksWith,
  'en:legend': enLegend,
  'en:onboarding': enOnboarding,
  'en:test-dynamic': enTestDynamic,
  'en:workout-tooltips': enWorkoutTooltips,
  'en:chat': enChat,
  'en:performance': enPerformance,
  'en:fitness': enFitness,
  'en:settings': enSettings,
  'en:integrations': enIntegrations,
  'en:coaching': enCoaching,
  'en:cookies': enCookies,
  'en:report': enReport,
  'en:admin-stats': enAdminStats,
  'en:quotas': enQuotas,
  'en:developer': enDeveloper,
  'en:server-errors': enServerErrors
}

/** Lets Tolgee wait for the messages of the current page before it switches language. */
function lazyMessages() {
  const namespaces = Object.keys(ENGLISH_MESSAGES).map((key) => key.replace(/^en:/, ''))
  return Object.fromEntries(
    LAZY_LOCALES.flatMap((locale) =>
      namespaces.map((ns) => {
        const key = `${locale}:${ns}`
        return [key, async () => (await loadLocaleMessages(locale))[key] ?? {}]
      })
    )
  )
}

export default defineNuxtPlugin(async (nuxtApp) => {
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
    ? LANGUAGE_MAP[sessionUser.language]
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

  // Loaded before the first render, so server and client render the same language.
  const initialMessages = await loadLocaleMessages(initialLanguage)

  const tolgee = builder.init({
    language: initialLanguage,
    // English is the source of truth: any key missing from the active locale's
    // static data resolves against `en` instead of rendering the raw key.
    // Without this, a Hungarian visitor sees the literal identifier
    // (`upload_title`) wherever a translation has not landed yet.
    // See docs/04-guides/localization.md, "Missing Translations and the
    // English Fallback" (CW-524).
    fallbackLanguage: 'en',
    staticData: {
      ...ENGLISH_MESSAGES,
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
    // don't show English first.
    tolgee.on('pendingLanguage', ({ value: locale }) => {
      void loadLocaleMessages(locale).then((messages) => tolgee.addStaticData(messages))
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
              newIsoCode = LANGUAGE_MAP[resolvedAiLang] ?? null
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
