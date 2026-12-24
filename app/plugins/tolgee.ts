import { Tolgee, DevTools, LanguageDetector, LanguageStorage } from '@tolgee/web'
import { FormatIcu } from '@tolgee/format-icu'
import { VueTolgee } from '@tolgee/vue'

import enCommon from '../i18n/en/common.json'
import enDashboard from '../i18n/en/dashboard.json'
import enActivities from '../i18n/en/activities.json'
import enLibrary from '../i18n/en/library.json'
import enPlannedWorkout from '../i18n/en/planned-workout.json'
import enWorkout from '../i18n/en/workout.json'
import enProfile from '../i18n/en/profile.json'
import enHero from '../i18n/en/hero.json'
import enNutrition from '../i18n/en/nutrition.json'
import enHowItWorks from '../i18n/en/how-it-works.json'
import enArchitecture from '../i18n/en/architecture.json'
import enBento from '../i18n/en/bento.json'
import enGoals from '../i18n/en/goals.json'
import enEvents from '../i18n/en/events.json'
import enCommunity from '../i18n/en/community.json'
import enPricing from '../i18n/en/pricing.json'
import enAuth from '../i18n/en/auth.json'
import enSupport from '../i18n/en/support.json'
import enStories from '../i18n/en/stories.json'
import enPartners from '../i18n/en/partners.json'
import enWorksWith from '../i18n/en/works-with.json'
import enLegend from '../i18n/en/legend.json'
import enOnboarding from '../i18n/en/onboarding.json'
import enHuBento from '../i18n/en/hu-bento.json'
import enTestDynamic from '../i18n/en/test-dynamic.json'
import enWorkoutTooltips from '../i18n/en/workout-tooltips.json'
import enChat from '../i18n/en/chat.json'
import enPerformance from '../i18n/en/performance.json'
import enFitness from '../i18n/en/fitness.json'
import enSettings from '../i18n/en/settings.json'
import enIntegrations from '../i18n/en/integrations.json'
import enCoaching from '../i18n/en/coaching.json'
import enReport from '../i18n/en/report.json'
import enAdminStats from '../i18n/en/admin-stats.json'
import enQuotas from '../i18n/en/quotas.json'

import enPublicCoach from '../i18n/en/public-coach.json'
import enPlans from '../i18n/en/plans.json'
import enShare from '../i18n/en/share.json'
import enRecommendations from '../i18n/en/recommendations.json'
import esPublicCoach from '../i18n/es/public-coach.json'
import esPlans from '../i18n/es/plans.json'
import esShare from '../i18n/es/share.json'
import esRecommendations from '../i18n/es/recommendations.json'
import huPublicCoach from '../i18n/hu/public-coach.json'
import huPlans from '../i18n/hu/plans.json'
import huShare from '../i18n/hu/share.json'
import huRecommendations from '../i18n/hu/recommendations.json'
import dePublicCoach from '../i18n/de/public-coach.json'
import dePlans from '../i18n/de/plans.json'
import deShare from '../i18n/de/share.json'
import deRecommendations from '../i18n/de/recommendations.json'
import frPublicCoach from '../i18n/fr/public-coach.json'
import frPlans from '../i18n/fr/plans.json'
import frShare from '../i18n/fr/share.json'
import frRecommendations from '../i18n/fr/recommendations.json'
import itPublicCoach from '../i18n/it/public-coach.json'
import itPlans from '../i18n/it/plans.json'
import itShare from '../i18n/it/share.json'
import itRecommendations from '../i18n/it/recommendations.json'
import nlPublicCoach from '../i18n/nl/public-coach.json'
import nlPlans from '../i18n/nl/plans.json'
import nlShare from '../i18n/nl/share.json'
import nlRecommendations from '../i18n/nl/recommendations.json'
import ruPublicCoach from '../i18n/ru/public-coach.json'
import ruPlans from '../i18n/ru/plans.json'
import ruShare from '../i18n/ru/share.json'
import ruRecommendations from '../i18n/ru/recommendations.json'
import jaPublicCoach from '../i18n/ja/public-coach.json'
import jaPlans from '../i18n/ja/plans.json'
import jaShare from '../i18n/ja/share.json'
import jaRecommendations from '../i18n/ja/recommendations.json'
import zhPublicCoach from '../i18n/zh/public-coach.json'
import zhPlans from '../i18n/zh/plans.json'
import zhShare from '../i18n/zh/share.json'
import zhRecommendations from '../i18n/zh/recommendations.json'

import esCommon from '../i18n/es/common.json'
import esDashboard from '../i18n/es/dashboard.json'
import esActivities from '../i18n/es/activities.json'
import esLibrary from '../i18n/es/library.json'
import esPlannedWorkout from '../i18n/es/planned-workout.json'
import esWorkout from '../i18n/es/workout.json'
import esProfile from '../i18n/es/profile.json'
import esHero from '../i18n/es/hero.json'
import esNutrition from '../i18n/es/nutrition.json'
import esHowItWorks from '../i18n/es/how-it-works.json'
import esArchitecture from '../i18n/es/architecture.json'
import esBento from '../i18n/es/bento.json'
import esGoals from '../i18n/es/goals.json'
import esEvents from '../i18n/es/events.json'
import esCommunity from '../i18n/es/community.json'
import esPricing from '../i18n/es/pricing.json'
import esAuth from '../i18n/es/auth.json'
import esSupport from '../i18n/es/support.json'
import esStories from '../i18n/es/stories.json'
import esWorksWith from '../i18n/es/works-with.json'
import esLegend from '../i18n/es/legend.json'
import esOnboarding from '../i18n/es/onboarding.json'
import esHuBento from '../i18n/es/hu-bento.json'
import esTestDynamic from '../i18n/es/test-dynamic.json'
import esWorkoutTooltips from '../i18n/es/workout-tooltips.json'
import esChat from '../i18n/es/chat.json'
import esPerformance from '../i18n/es/performance.json'
import esFitness from '../i18n/es/fitness.json'
import esSettings from '../i18n/es/settings.json'
import esIntegrations from '../i18n/es/integrations.json'
import esCoaching from '../i18n/es/coaching.json'
import esReport from '../i18n/es/report.json'
import esAdminStats from '../i18n/es/admin-stats.json'

import huCommon from '../i18n/hu/common.json'
import huDashboard from '../i18n/hu/dashboard.json'
import huActivities from '../i18n/hu/activities.json'
import huLibrary from '../i18n/hu/library.json'
import huPlannedWorkout from '../i18n/hu/planned-workout.json'
import huWorkout from '../i18n/hu/workout.json'
import huProfile from '../i18n/hu/profile.json'
import huHero from '../i18n/hu/hero.json'
import huNutrition from '../i18n/hu/nutrition.json'
import huHowItWorks from '../i18n/hu/how-it-works.json'
import huArchitecture from '../i18n/hu/architecture.json'
import huBento from '../i18n/hu/bento.json'
import huGoals from '../i18n/hu/goals.json'
import huEvents from '../i18n/hu/events.json'
import huCommunity from '../i18n/hu/community.json'
import huPricing from '../i18n/hu/pricing.json'
import huAuth from '../i18n/hu/auth.json'
import huSupport from '../i18n/hu/support.json'
import huStories from '../i18n/hu/stories.json'
import huPartners from '../i18n/hu/partners.json'
import huLegend from '../i18n/hu/legend.json'
import huOnboarding from '../i18n/hu/onboarding.json'
import huWorksWith from '../i18n/hu/works-with.json'
import huHuBento from '../i18n/hu/hu-bento.json'
import huTestDynamic from '../i18n/hu/test-dynamic.json'
import huWorkoutTooltips from '../i18n/hu/workout-tooltips.json'
import huChat from '../i18n/hu/chat.json'
import huPerformance from '../i18n/hu/performance.json'
import huFitness from '../i18n/hu/fitness.json'
import huSettings from '../i18n/hu/settings.json'
import huIntegrations from '../i18n/hu/integrations.json'
import huCoaching from '../i18n/hu/coaching.json'
import huReport from '../i18n/hu/report.json'

import deCommon from '../i18n/de/common.json'
import deDashboard from '../i18n/de/dashboard.json'
import deActivities from '../i18n/de/activities.json'
import deLibrary from '../i18n/de/library.json'
import dePlannedWorkout from '../i18n/de/planned-workout.json'
import deWorkout from '../i18n/de/workout.json'
import deProfile from '../i18n/de/profile.json'
import deHero from '../i18n/de/hero.json'
import deNutrition from '../i18n/de/nutrition.json'
import deHowItWorks from '../i18n/de/how-it-works.json'
import deArchitecture from '../i18n/de/architecture.json'
import deBento from '../i18n/de/bento.json'
import deGoals from '../i18n/de/goals.json'
import deEvents from '../i18n/de/events.json'
import deCommunity from '../i18n/de/community.json'
import dePricing from '../i18n/de/pricing.json'
import deAuth from '../i18n/de/auth.json'
import deSupport from '../i18n/de/support.json'
import deStories from '../i18n/de/stories.json'
import deChat from '../i18n/de/chat.json'
import deFitness from '../i18n/de/fitness.json'
import deSettings from '../i18n/de/settings.json'
import deLegend from '../i18n/de/legend.json'
import deOnboarding from '../i18n/de/onboarding.json'
import dePerformance from '../i18n/de/performance.json'
import deWorkoutTooltips from '../i18n/de/workout-tooltips.json'
import deHuBento from '../i18n/de/hu-bento.json'
import deTestDynamic from '../i18n/de/test-dynamic.json'
import deWorksWith from '../i18n/de/works-with.json'
import deIntegrations from '../i18n/de/integrations.json'
import deCoaching from '../i18n/de/coaching.json'
import deReport from '../i18n/de/report.json'

import frCommon from '../i18n/fr/common.json'
import frDashboard from '../i18n/fr/dashboard.json'
import frActivities from '../i18n/fr/activities.json'
import frLibrary from '../i18n/fr/library.json'
import frPlannedWorkout from '../i18n/fr/planned-workout.json'
import frWorkout from '../i18n/fr/workout.json'
import frProfile from '../i18n/fr/profile.json'
import frHero from '../i18n/fr/hero.json'
import frNutrition from '../i18n/fr/nutrition.json'
import frHowItWorks from '../i18n/fr/how-it-works.json'
import frArchitecture from '../i18n/fr/architecture.json'
import frBento from '../i18n/fr/bento.json'
import frGoals from '../i18n/fr/goals.json'
import frEvents from '../i18n/fr/events.json'
import frCommunity from '../i18n/fr/community.json'
import frPricing from '../i18n/fr/pricing.json'
import frAuth from '../i18n/fr/auth.json'
import frChat from '../i18n/fr/chat.json'
import frFitness from '../i18n/fr/fitness.json'
import frSettings from '../i18n/fr/settings.json'
import frLegend from '../i18n/fr/legend.json'
import frOnboarding from '../i18n/fr/onboarding.json'
import frPerformance from '../i18n/fr/performance.json'
import frWorkoutTooltips from '../i18n/fr/workout-tooltips.json'
import frHuBento from '../i18n/fr/hu-bento.json'
import frStories from '../i18n/fr/stories.json'
import frSupport from '../i18n/fr/support.json'
import frTestDynamic from '../i18n/fr/test-dynamic.json'
import frWorksWith from '../i18n/fr/works-with.json'
import frIntegrations from '../i18n/fr/integrations.json'
import frCoaching from '../i18n/fr/coaching.json'
import frReport from '../i18n/fr/report.json'

import itCommon from '../i18n/it/common.json'
import itDashboard from '../i18n/it/dashboard.json'
import itActivities from '../i18n/it/activities.json'
import itLibrary from '../i18n/it/library.json'
import itPlannedWorkout from '../i18n/it/planned-workout.json'
import itWorkout from '../i18n/it/workout.json'
import itProfile from '../i18n/it/profile.json'
import itHero from '../i18n/it/hero.json'
import itNutrition from '../i18n/it/nutrition.json'
import itHowItWorks from '../i18n/it/how-it-works.json'
import itArchitecture from '../i18n/it/architecture.json'
import itBento from '../i18n/it/bento.json'
import itGoals from '../i18n/it/goals.json'
import itEvents from '../i18n/it/events.json'
import itCommunity from '../i18n/it/community.json'
import itPricing from '../i18n/it/pricing.json'
import itAuth from '../i18n/it/auth.json'
import itChat from '../i18n/it/chat.json'
import itFitness from '../i18n/it/fitness.json'
import itSettings from '../i18n/it/settings.json'
import itWorkoutTooltips from '../i18n/it/workout-tooltips.json'
import itLegend from '../i18n/it/legend.json'
import itOnboarding from '../i18n/it/onboarding.json'
import itPerformance from '../i18n/it/performance.json'
import itHuBento from '../i18n/it/hu-bento.json'
import itStories from '../i18n/it/stories.json'
import itSupport from '../i18n/it/support.json'
import itTestDynamic from '../i18n/it/test-dynamic.json'
import itWorksWith from '../i18n/it/works-with.json'
import itIntegrations from '../i18n/it/integrations.json'
import itCoaching from '../i18n/it/coaching.json'
import itReport from '../i18n/it/report.json'

import nlCommon from '../i18n/nl/common.json'
import nlDashboard from '../i18n/nl/dashboard.json'
import nlActivities from '../i18n/nl/activities.json'
import nlLibrary from '../i18n/nl/library.json'
import nlPlannedWorkout from '../i18n/nl/planned-workout.json'
import nlWorkout from '../i18n/nl/workout.json'
import nlProfile from '../i18n/nl/profile.json'
import nlHero from '../i18n/nl/hero.json'
import nlNutrition from '../i18n/nl/nutrition.json'
import nlHowItWorks from '../i18n/nl/how-it-works.json'
import nlArchitecture from '../i18n/nl/architecture.json'
import nlBento from '../i18n/nl/bento.json'
import nlGoals from '../i18n/nl/goals.json'
import nlEvents from '../i18n/nl/events.json'
import nlCommunity from '../i18n/nl/community.json'
import nlPricing from '../i18n/nl/pricing.json'
import nlAuth from '../i18n/nl/auth.json'
import nlChat from '../i18n/nl/chat.json'
import nlFitness from '../i18n/nl/fitness.json'
import nlSettings from '../i18n/nl/settings.json'
import nlWorkoutTooltips from '../i18n/nl/workout-tooltips.json'
import nlLegend from '../i18n/nl/legend.json'
import nlOnboarding from '../i18n/nl/onboarding.json'
import nlPerformance from '../i18n/nl/performance.json'
import nlHuBento from '../i18n/nl/hu-bento.json'
import nlStories from '../i18n/nl/stories.json'
import nlSupport from '../i18n/nl/support.json'
import nlTestDynamic from '../i18n/nl/test-dynamic.json'
import nlWorksWith from '../i18n/nl/works-with.json'
import nlIntegrations from '../i18n/nl/integrations.json'
import nlCoaching from '../i18n/nl/coaching.json'
import nlReport from '../i18n/nl/report.json'

import ruCommon from '../i18n/ru/common.json'
import ruDashboard from '../i18n/ru/dashboard.json'
import ruActivities from '../i18n/ru/activities.json'
import ruLibrary from '../i18n/ru/library.json'
import ruPlannedWorkout from '../i18n/ru/planned-workout.json'
import ruWorkout from '../i18n/ru/workout.json'
import ruProfile from '../i18n/ru/profile.json'
import ruHero from '../i18n/ru/hero.json'
import ruNutrition from '../i18n/ru/nutrition.json'
import ruHowItWorks from '../i18n/ru/how-it-works.json'
import ruArchitecture from '../i18n/ru/architecture.json'
import ruBento from '../i18n/ru/bento.json'
import ruGoals from '../i18n/ru/goals.json'
import ruEvents from '../i18n/ru/events.json'
import ruCommunity from '../i18n/ru/community.json'
import ruPricing from '../i18n/ru/pricing.json'
import ruAuth from '../i18n/ru/auth.json'
import ruChat from '../i18n/ru/chat.json'
import ruFitness from '../i18n/ru/fitness.json'
import ruSettings from '../i18n/ru/settings.json'
import ruWorkoutTooltips from '../i18n/ru/workout-tooltips.json'
import ruLegend from '../i18n/ru/legend.json'
import ruOnboarding from '../i18n/ru/onboarding.json'
import ruPerformance from '../i18n/ru/performance.json'
import ruHuBento from '../i18n/ru/hu-bento.json'
import ruStories from '../i18n/ru/stories.json'
import ruSupport from '../i18n/ru/support.json'
import ruTestDynamic from '../i18n/ru/test-dynamic.json'
import ruWorksWith from '../i18n/ru/works-with.json'
import ruIntegrations from '../i18n/ru/integrations.json'
import ruCoaching from '../i18n/ru/coaching.json'
import ruReport from '../i18n/ru/report.json'

import jaCommon from '../i18n/ja/common.json'
import jaDashboard from '../i18n/ja/dashboard.json'
import jaActivities from '../i18n/ja/activities.json'
import jaLibrary from '../i18n/ja/library.json'
import jaPlannedWorkout from '../i18n/ja/planned-workout.json'
import jaWorkout from '../i18n/ja/workout.json'
import jaProfile from '../i18n/ja/profile.json'
import jaHero from '../i18n/ja/hero.json'
import jaNutrition from '../i18n/ja/nutrition.json'
import jaHowItWorks from '../i18n/ja/how-it-works.json'
import jaArchitecture from '../i18n/ja/architecture.json'
import jaBento from '../i18n/ja/bento.json'
import jaGoals from '../i18n/ja/goals.json'
import jaEvents from '../i18n/ja/events.json'
import jaCommunity from '../i18n/ja/community.json'
import jaPricing from '../i18n/ja/pricing.json'
import jaAuth from '../i18n/ja/auth.json'
import jaChat from '../i18n/ja/chat.json'
import jaFitness from '../i18n/ja/fitness.json'
import jaSettings from '../i18n/ja/settings.json'
import jaWorkoutTooltips from '../i18n/ja/workout-tooltips.json'
import jaLegend from '../i18n/ja/legend.json'
import jaOnboarding from '../i18n/ja/onboarding.json'
import jaPerformance from '../i18n/ja/performance.json'
import jaHuBento from '../i18n/ja/hu-bento.json'
import jaStories from '../i18n/ja/stories.json'
import jaSupport from '../i18n/ja/support.json'
import jaTestDynamic from '../i18n/ja/test-dynamic.json'
import jaWorksWith from '../i18n/ja/works-with.json'
import jaIntegrations from '../i18n/ja/integrations.json'
import jaCoaching from '../i18n/ja/coaching.json'
import jaReport from '../i18n/ja/report.json'

import zhCommon from '../i18n/zh/common.json'
import zhDashboard from '../i18n/zh/dashboard.json'
import zhActivities from '../i18n/zh/activities.json'
import zhLibrary from '../i18n/zh/library.json'
import zhPlannedWorkout from '../i18n/zh/planned-workout.json'
import zhWorkout from '../i18n/zh/workout.json'
import zhProfile from '../i18n/zh/profile.json'
import zhHero from '../i18n/zh/hero.json'
import zhNutrition from '../i18n/zh/nutrition.json'
import zhHowItWorks from '../i18n/zh/how-it-works.json'
import zhArchitecture from '../i18n/zh/architecture.json'
import zhBento from '../i18n/zh/bento.json'
import zhGoals from '../i18n/zh/goals.json'
import zhEvents from '../i18n/zh/events.json'
import zhCommunity from '../i18n/zh/community.json'
import zhPricing from '../i18n/zh/pricing.json'
import zhAuth from '../i18n/zh/auth.json'
import zhChat from '../i18n/zh/chat.json'
import zhFitness from '../i18n/zh/fitness.json'
import zhSettings from '../i18n/zh/settings.json'
import zhWorkoutTooltips from '../i18n/zh/workout-tooltips.json'
import zhLegend from '../i18n/zh/legend.json'
import zhOnboarding from '../i18n/zh/onboarding.json'
import zhPerformance from '../i18n/zh/performance.json'
import zhHuBento from '../i18n/zh/hu-bento.json'
import zhStories from '../i18n/zh/stories.json'
import zhSupport from '../i18n/zh/support.json'
import zhTestDynamic from '../i18n/zh/test-dynamic.json'
import zhWorksWith from '../i18n/zh/works-with.json'
import zhIntegrations from '../i18n/zh/integrations.json'
import zhCoaching from '../i18n/zh/coaching.json'
import zhReport from '../i18n/zh/report.json'
import {
  AI_LANGUAGE_TO_UI_LOCALE,
  detectBrowserUiLocale,
  isDefaultLanguagePreference,
  LOCALE_COOKIE_NAME,
  normalizeUiLocale,
  parseAcceptLanguageHeader,
  type UiLocale
} from '#shared/ui-locale'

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

/**
 * Credentials for Tolgee's in-context translation DevTools.
 *
 * These live in `runtimeConfig.public.tolgee`, which nuxt.config.ts declares
 * *only* under its `$development` block — a production build has no such key
 * (CW-610). Access is therefore optional and guarded by `import.meta.dev`,
 * which Vite replaces with `false` at build time so the lookup is dropped
 * entirely from the production bundle.
 */
type TolgeeDevCredentials = { apiUrl?: string; apiKey?: string }

export default defineNuxtPlugin((nuxtApp) => {
  const config = useRuntimeConfig()
  const { apiUrl, apiKey }: TolgeeDevCredentials = import.meta.dev
    ? (((config.public as Record<string, unknown>).tolgee as TolgeeDevCredentials | undefined) ??
      {})
    : {}
  const canUseDevTools = import.meta.client && import.meta.dev && Boolean(apiUrl) && Boolean(apiKey)

  const builder = Tolgee().use(FormatIcu())

  // LanguageDetector and LanguageStorage use localStorage/navigator — browser only.
  // DevTools also requires a browser context + valid API credentials.
  if (import.meta.client) {
    builder.use(LanguageDetector()).use(LanguageStorage())

    if (canUseDevTools) {
      builder.use(DevTools())
    }
  }

  // Determine initial language:
  // ?lang= > cookie > explicit user preference > browser > default session/en
  const localeCookie = useCookie(LOCALE_COOKIE_NAME, { maxAge: 60 * 60 * 24 * 365 })
  const { data: session } = useAuth()
  const route = useRoute()
  const langFromQuery = normalizeUiLocale(route.query.lang)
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

  if (langFromQuery) {
    initialLanguage = langFromQuery
    localeCookie.value = langFromQuery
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
      'en:common': enCommon,
      'en:public-coach': enPublicCoach,
      'en:plans': enPlans,
      'en:share': enShare,
      'en:recommendations': enRecommendations,
      'en:dashboard': enDashboard,
      'en:activities': enActivities,
      'en:library': enLibrary,
      'en:planned-workout': enPlannedWorkout,
      'en:workout': enWorkout,
      'en:profile': enProfile,
      'en:hero': enHero,
      'en:nutrition': enNutrition,
      'en:how-it-works': enHowItWorks,
      'en:architecture': enArchitecture,
      'en:bento': enBento,
      'en:goals': enGoals,
      'en:events': enEvents,
      'en:community': enCommunity,
      'en:pricing': enPricing,
      'en:auth': enAuth,
      'en:support': enSupport,
      'en:stories': enStories,
      'en:partners': enPartners,
      'en:works-with': enWorksWith,
      'en:legend': enLegend,
      'en:onboarding': enOnboarding,
      'en:hu-bento': enHuBento,
      'en:test-dynamic': enTestDynamic,
      'en:workout-tooltips': enWorkoutTooltips,
      'en:chat': enChat,
      'en:performance': enPerformance,
      'en:fitness': enFitness,
      'en:settings': enSettings,
      'en:integrations': enIntegrations,
      'en:coaching': enCoaching,
      'en:report': enReport,
      'en:admin-stats': enAdminStats,
      'en:quotas': enQuotas,

      'es:common': esCommon,
      'es:public-coach': esPublicCoach,
      'es:plans': esPlans,
      'es:share': esShare,
      'es:recommendations': esRecommendations,
      'es:dashboard': esDashboard,
      'es:activities': esActivities,
      'es:library': esLibrary,
      'es:planned-workout': esPlannedWorkout,
      'es:workout': esWorkout,
      'es:profile': esProfile,
      'es:hero': esHero,
      'es:nutrition': esNutrition,
      'es:how-it-works': esHowItWorks,
      'es:architecture': esArchitecture,
      'es:bento': esBento,
      'es:goals': esGoals,
      'es:events': esEvents,
      'es:community': esCommunity,
      'es:pricing': esPricing,
      'es:auth': esAuth,
      'es:support': esSupport,
      'es:stories': esStories,
      'es:partners': enPartners,
      'es:works-with': esWorksWith,
      'es:legend': esLegend,
      'es:onboarding': esOnboarding,
      'es:hu-bento': esHuBento,
      'es:test-dynamic': esTestDynamic,
      'es:workout-tooltips': esWorkoutTooltips,
      'es:chat': esChat,
      'es:performance': esPerformance,
      'es:fitness': esFitness,
      'es:settings': esSettings,
      'es:integrations': esIntegrations,
      'es:coaching': esCoaching,
      'es:report': esReport,
      'es:admin-stats': esAdminStats,

      'hu:common': huCommon,
      'hu:public-coach': huPublicCoach,
      'hu:plans': huPlans,
      'hu:share': huShare,
      'hu:recommendations': huRecommendations,
      'hu:dashboard': huDashboard,
      'hu:activities': huActivities,
      'hu:library': huLibrary,
      'hu:planned-workout': huPlannedWorkout,
      'hu:workout': huWorkout,
      'hu:profile': huProfile,
      'hu:hero': huHero,
      'hu:nutrition': huNutrition,
      'hu:how-it-works': huHowItWorks,
      'hu:architecture': huArchitecture,
      'hu:bento': huBento,
      'hu:goals': huGoals,
      'hu:events': huEvents,
      'hu:community': huCommunity,
      'hu:pricing': huPricing,
      'hu:auth': huAuth,
      'hu:support': huSupport,
      'hu:stories': huStories,
      'hu:partners': huPartners,
      'hu:legend': huLegend,
      'hu:onboarding': huOnboarding,
      'hu:works-with': huWorksWith,
      'hu:hu-bento': huHuBento,
      'hu:test-dynamic': huTestDynamic,
      'hu:workout-tooltips': huWorkoutTooltips,
      'hu:chat': huChat,
      'hu:performance': huPerformance,
      'hu:fitness': huFitness,
      'hu:settings': huSettings,
      'hu:integrations': huIntegrations,
      'hu:coaching': huCoaching,
      'hu:report': huReport,

      'de:common': deCommon,
      'de:public-coach': dePublicCoach,
      'de:plans': dePlans,
      'de:share': deShare,
      'de:recommendations': deRecommendations,
      'de:dashboard': deDashboard,
      'de:activities': deActivities,
      'de:library': deLibrary,
      'de:planned-workout': dePlannedWorkout,
      'de:workout': deWorkout,
      'de:profile': deProfile,
      'de:hero': deHero,
      'de:nutrition': deNutrition,
      'de:how-it-works': deHowItWorks,
      'de:architecture': deArchitecture,
      'de:bento': deBento,
      'de:goals': deGoals,
      'de:events': deEvents,
      'de:community': deCommunity,
      'de:pricing': dePricing,
      'de:auth': deAuth,
      'de:support': deSupport,
      'de:stories': deStories,
      'de:partners': enPartners,
      'de:chat': deChat,
      'de:fitness': deFitness,
      'de:hu-bento': deHuBento,
      'de:test-dynamic': deTestDynamic,
      'de:works-with': deWorksWith,
      'de:settings': deSettings,
      'de:legend': deLegend,
      'de:onboarding': deOnboarding,
      'de:performance': dePerformance,
      'de:workout-tooltips': deWorkoutTooltips,
      'de:integrations': deIntegrations,
      'de:coaching': deCoaching,
      'de:report': deReport,

      'fr:common': frCommon,
      'fr:public-coach': frPublicCoach,
      'fr:plans': frPlans,
      'fr:share': frShare,
      'fr:recommendations': frRecommendations,
      'fr:dashboard': frDashboard,
      'fr:activities': frActivities,
      'fr:library': frLibrary,
      'fr:planned-workout': frPlannedWorkout,
      'fr:workout': frWorkout,
      'fr:profile': frProfile,
      'fr:hero': frHero,
      'fr:nutrition': frNutrition,
      'fr:how-it-works': frHowItWorks,
      'fr:architecture': frArchitecture,
      'fr:bento': frBento,
      'fr:goals': frGoals,
      'fr:events': frEvents,
      'fr:community': frCommunity,
      'fr:pricing': frPricing,
      'fr:auth': frAuth,
      'fr:chat': frChat,
      'fr:fitness': frFitness,
      'fr:hu-bento': frHuBento,
      'fr:stories': frStories,
      'fr:partners': enPartners,
      'fr:support': frSupport,
      'fr:test-dynamic': frTestDynamic,
      'fr:works-with': frWorksWith,
      'fr:settings': frSettings,
      'fr:legend': frLegend,
      'fr:onboarding': frOnboarding,
      'fr:performance': frPerformance,
      'fr:workout-tooltips': frWorkoutTooltips,
      'fr:integrations': frIntegrations,
      'fr:coaching': frCoaching,
      'fr:report': frReport,

      'it:common': itCommon,
      'it:public-coach': itPublicCoach,
      'it:plans': itPlans,
      'it:share': itShare,
      'it:recommendations': itRecommendations,
      'it:dashboard': itDashboard,
      'it:activities': itActivities,
      'it:library': itLibrary,
      'it:planned-workout': itPlannedWorkout,
      'it:workout': itWorkout,
      'it:profile': itProfile,
      'it:hero': itHero,
      'it:nutrition': itNutrition,
      'it:how-it-works': itHowItWorks,
      'it:architecture': itArchitecture,
      'it:bento': itBento,
      'it:goals': itGoals,
      'it:events': itEvents,
      'it:community': itCommunity,
      'it:pricing': itPricing,
      'it:auth': itAuth,
      'it:chat': itChat,
      'it:hu-bento': itHuBento,
      'it:stories': itStories,
      'it:partners': enPartners,
      'it:support': itSupport,
      'it:test-dynamic': itTestDynamic,
      'it:works-with': itWorksWith,
      'it:fitness': itFitness,
      'it:settings': itSettings,
      'it:workout-tooltips': itWorkoutTooltips,
      'it:legend': itLegend,
      'it:onboarding': itOnboarding,
      'it:performance': itPerformance,
      'it:integrations': itIntegrations,
      'it:coaching': itCoaching,
      'it:report': itReport,

      'nl:common': nlCommon,
      'nl:public-coach': nlPublicCoach,
      'nl:plans': nlPlans,
      'nl:share': nlShare,
      'nl:recommendations': nlRecommendations,
      'nl:dashboard': nlDashboard,
      'nl:activities': nlActivities,
      'nl:library': nlLibrary,
      'nl:planned-workout': nlPlannedWorkout,
      'nl:workout': nlWorkout,
      'nl:profile': nlProfile,
      'nl:hero': nlHero,
      'nl:nutrition': nlNutrition,
      'nl:how-it-works': nlHowItWorks,
      'nl:architecture': nlArchitecture,
      'nl:bento': nlBento,
      'nl:goals': nlGoals,
      'nl:events': nlEvents,
      'nl:community': nlCommunity,
      'nl:pricing': nlPricing,
      'nl:auth': nlAuth,
      'nl:chat': nlChat,
      'nl:hu-bento': nlHuBento,
      'nl:stories': nlStories,
      'nl:partners': enPartners,
      'nl:support': nlSupport,
      'nl:test-dynamic': nlTestDynamic,
      'nl:works-with': nlWorksWith,
      'nl:fitness': nlFitness,
      'nl:settings': nlSettings,
      'nl:workout-tooltips': nlWorkoutTooltips,
      'nl:legend': nlLegend,
      'nl:onboarding': nlOnboarding,
      'nl:performance': nlPerformance,
      'nl:integrations': nlIntegrations,
      'nl:coaching': nlCoaching,
      'nl:report': nlReport,

      'ru:common': ruCommon,
      'ru:public-coach': ruPublicCoach,
      'ru:plans': ruPlans,
      'ru:share': ruShare,
      'ru:recommendations': ruRecommendations,
      'ru:dashboard': ruDashboard,
      'ru:activities': ruActivities,
      'ru:library': ruLibrary,
      'ru:planned-workout': ruPlannedWorkout,
      'ru:workout': ruWorkout,
      'ru:profile': ruProfile,
      'ru:hero': ruHero,
      'ru:nutrition': ruNutrition,
      'ru:how-it-works': ruHowItWorks,
      'ru:architecture': ruArchitecture,
      'ru:bento': ruBento,
      'ru:goals': ruGoals,
      'ru:events': ruEvents,
      'ru:community': ruCommunity,
      'ru:pricing': ruPricing,
      'ru:auth': ruAuth,
      'ru:chat': ruChat,
      'ru:hu-bento': ruHuBento,
      'ru:stories': ruStories,
      'ru:partners': enPartners,
      'ru:support': ruSupport,
      'ru:test-dynamic': ruTestDynamic,
      'ru:works-with': ruWorksWith,
      'ru:fitness': ruFitness,
      'ru:settings': ruSettings,
      'ru:workout-tooltips': ruWorkoutTooltips,
      'ru:legend': ruLegend,
      'ru:onboarding': ruOnboarding,
      'ru:performance': ruPerformance,
      'ru:integrations': ruIntegrations,
      'ru:coaching': ruCoaching,
      'ru:report': ruReport,

      'ja:common': jaCommon,
      'ja:public-coach': jaPublicCoach,
      'ja:plans': jaPlans,
      'ja:share': jaShare,
      'ja:recommendations': jaRecommendations,
      'ja:dashboard': jaDashboard,
      'ja:activities': jaActivities,
      'ja:library': jaLibrary,
      'ja:planned-workout': jaPlannedWorkout,
      'ja:workout': jaWorkout,
      'ja:profile': jaProfile,
      'ja:hero': jaHero,
      'ja:nutrition': jaNutrition,
      'ja:how-it-works': jaHowItWorks,
      'ja:architecture': jaArchitecture,
      'ja:bento': jaBento,
      'ja:goals': jaGoals,
      'ja:events': jaEvents,
      'ja:community': jaCommunity,
      'ja:pricing': jaPricing,
      'ja:auth': jaAuth,
      'ja:chat': jaChat,
      'ja:hu-bento': jaHuBento,
      'ja:stories': jaStories,
      'ja:partners': enPartners,
      'ja:support': jaSupport,
      'ja:test-dynamic': jaTestDynamic,
      'ja:works-with': jaWorksWith,
      'ja:fitness': jaFitness,
      'ja:settings': jaSettings,
      'ja:workout-tooltips': jaWorkoutTooltips,
      'ja:legend': jaLegend,
      'ja:onboarding': jaOnboarding,
      'ja:performance': jaPerformance,
      'ja:integrations': jaIntegrations,
      'ja:coaching': jaCoaching,
      'ja:report': jaReport,

      'zh:common': zhCommon,
      'zh:public-coach': zhPublicCoach,
      'zh:plans': zhPlans,
      'zh:share': zhShare,
      'zh:recommendations': zhRecommendations,
      'zh:dashboard': zhDashboard,
      'zh:activities': zhActivities,
      'zh:library': zhLibrary,
      'zh:planned-workout': zhPlannedWorkout,
      'zh:workout': zhWorkout,
      'zh:profile': zhProfile,
      'zh:hero': zhHero,
      'zh:nutrition': zhNutrition,
      'zh:how-it-works': zhHowItWorks,
      'zh:architecture': zhArchitecture,
      'zh:bento': zhBento,
      'zh:goals': zhGoals,
      'zh:events': zhEvents,
      'zh:community': zhCommunity,
      'zh:pricing': zhPricing,
      'zh:auth': zhAuth,
      'zh:chat': zhChat,
      'zh:hu-bento': zhHuBento,
      'zh:stories': zhStories,
      'zh:partners': enPartners,
      'zh:support': zhSupport,
      'zh:test-dynamic': zhTestDynamic,
      'zh:works-with': zhWorksWith,
      'zh:fitness': zhFitness,
      'zh:settings': zhSettings,
      'zh:workout-tooltips': zhWorkoutTooltips,
      'zh:legend': zhLegend,
      'zh:onboarding': zhOnboarding,
      'zh:performance': zhPerformance,
      'zh:integrations': zhIntegrations,
      'zh:coaching': zhCoaching,
      'zh:report': zhReport
    },
    ...(canUseDevTools ? { apiUrl, apiKey } : {})
  })

  if (import.meta.client) {
    // Only once hydration has finished: running Tolgee or applying the profile
    // language earlier changes translations under the server-rendered markup.
    // `app:mounted` is too early, because the layout is async and hydrates later.
    onNuxtReady(() => {
      void tolgee.run().then(() => {
        // Re-apply after run() in case LanguageStorage restored a previous locale
        if (langFromQuery && tolgee.getLanguage() !== langFromQuery) {
          void tolgee.changeLanguage(langFromQuery)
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
        if (langFromQuery && route.query.lang != null) {
          const query = { ...route.query }
          delete query.lang
          void navigateTo({ path: route.path, query, hash: route.hash }, { replace: true })
        }
      })

      // Watch for user language preference changes
      const userStore = useUserStore()
      // Skip the first sync when ?lang= already chose the locale for this visit
      let skipUserLangSync = Boolean(langFromQuery)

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
