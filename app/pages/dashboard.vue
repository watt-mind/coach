<template>
  <UDashboardPanel id="dashboard">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('dashboard_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="dashboardOverflowItems">
            <!-- First in the row: it appears later and must not push the others aside. -->
            <DashboardReleaseNotification />
            <DashboardTriggerMonitorButton />
            <NotificationDropdown />
            <UButton
              to="/workouts/upload"
              icon="i-ph-upload-simple-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="t('header_upload')"
            >
              <span class="hidden xl:inline">{{ t('header_upload') }}</span>
            </UButton>
            <UButton
              v-if="canUseDashboardActions"
              :loading="integrationStore.syncingData"
              :disabled="integrationStore.syncingData"
              color="neutral"
              variant="ghost"
              icon="i-ph-arrows-clockwise-bold"
              size="sm"
              :aria-label="t('header_sync_data')"
              @click="
                () => {
                  void handleSync()
                }
              "
            >
              <span class="hidden xl:inline">{{ t('header_sync_data') }}</span>
            </UButton>
            <UButton
              to="/chat?new=1"
              icon="i-ph-chat-circle-dots-bold"
              color="primary"
              variant="solid"
              size="sm"
              :aria-label="t('header_new_chat')"
            >
              <span class="hidden xl:inline">{{ t('header_new_chat') }}</span>
              <span class="md:hidden">{{ t('header_chat') }}</span>
            </UButton>

            <template #mobile>
              <LayoutNavbarIconButton
                v-if="canUseDashboardActions"
                icon="i-ph-arrows-clockwise-bold"
                :label="t('header_sync_data')"
                :loading="integrationStore.syncingData"
                :disabled="integrationStore.syncingData"
                @click="
                  () => {
                    void handleSync()
                  }
                "
              />
            </template>
          </LayoutPageNavbarActions>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div>
        <DashboardTodaySkeleton v-if="isLoading" />

        <!-- Onboarding View (New User) -->
        <div v-else-if="showFullSetupHub && onboardingStatus" class="p-4 sm:p-6 max-w-6xl mx-auto">
          <DashboardOnboardingView :status="onboardingStatus" @connect-later="handleConnectLater" />
        </div>

        <!-- Dashboard Grid -->
        <template v-else>
          <div class="mx-auto max-w-7xl space-y-3 sm:space-y-5">
            <header class="sm:flex sm:items-end sm:justify-between sm:gap-6">
              <div>
                <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
                  {{ $t({ key: 'navigation_section_today', ns: 'common' }) }}
                </h1>
                <p class="text-sm text-muted">{{ todayLabel }}</p>
              </div>
              <div class="sm:flex sm:items-center sm:gap-4">
                <UiGarminCredit class="sm:mt-0" />
                <div v-if="dataCredits?.strava" class="hidden sm:block">
                  <UiDataAttribution provider="strava" />
                </div>
              </div>
            </header>

            <DashboardSystemMessageCard />

            <DashboardAiPermissionCard />

            <div
              v-if="!onboardingStatus"
              class="flex items-center justify-between gap-3 rounded-xl border border-default bg-default px-4 py-3 sm:px-5"
            >
              <p class="text-sm text-muted" role="alert">
                {{ setupText('setup_status_load_failed') }}
              </p>
              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                :loading="onboardingStatusLoading"
                @click="refreshOnboardingStatus"
              >
                {{ $t({ key: 'retry', ns: 'common' }) }}
              </UButton>
            </div>
            <DashboardSetupProgressCard
              v-else-if="showCompactSetupCard"
              :status="onboardingStatus"
              :is-starting="isStartingInsight"
              @sync="handleSync"
              @start-insight="handleStartInsight"
              @complete="handleViewInsight"
              @dismiss="handleCompleteSetup('setup_dismissed')"
            />

            <!-- The answer: what to do today, and whether the athlete is ready for it. -->
            <DashboardTrainingRecommendationCard
              :key="dayKey"
              :checkin-loading="isMissing('checkin')"
              @open-details="openRecommendationModal"
              @open-checkin="openCheckinModal"
              @sync="handleSync"
              @schedule-changed="onScheduleChanged"
            />

            <DashboardPlanProposalCard :key="dayKey" @changed="onPlanChanged" />

            <div class="grid grid-cols-1 items-start gap-3 sm:gap-5 lg:grid-cols-3">
              <DashboardNutritionFuelingCard
                v-if="nutritionEnabled"
                class="lg:col-span-2"
                :nutrition="todayNutrition"
                :nutrition-date="dayKey"
                :active-feed="nutritionActiveFeed"
                :loading-feed="loadingNutrition || isMissing('nutrition')"
                :settings="nutritionSettings"
                :weight="userStore.currentWeightKg || 75"
                :loading="loadingNutrition || isMissing('nutrition')"
                :load-failed="nutritionFailed"
                @refresh="handleNutritionRefresh"
                @stale-feed="fetchTodayNutrition"
              />
              <DashboardNextUpCard
                :today="dayKey"
                :class="{ 'lg:col-span-3': !nutritionEnabled }"
                :workouts="upcomingWorkouts"
                :events="dashboardEvents"
                :loading="loadingUpcoming || isMissing('upcoming')"
                :error="upcomingWorkoutsError"
                @retry="fetchUpcomingWorkouts"
              />
            </div>

            <!-- One notice at a time: missing details can wait for the setup. -->
            <DashboardMissingDataBanner
              v-if="!showCompactSetupCard && missingFields.length > 0"
              :missing-fields="missingFields"
            />

            <DashboardThresholdPaceNotice />

            <DashboardEmailsOffNotice />

            <UCard
              v-if="userStore.losesAccessAfterTrial"
              :ui="{ root: 'rounded-xl', body: 'p-4 sm:px-5 sm:py-4' }"
            >
              <div class="flex flex-col justify-between gap-4 md:flex-row md:items-center">
                <div class="flex items-start gap-3">
                  <UIcon
                    name="i-ph-gift-bold"
                    class="mt-0.5 size-5 shrink-0"
                    :class="isTrialEndingSoon ? 'text-warning' : 'text-primary'"
                  />
                  <div>
                    <div class="flex flex-wrap items-center gap-2">
                      <h3 class="text-sm font-semibold text-highlighted">
                        {{ trialAccessTitle }}
                      </h3>
                      <UBadge
                        :color="isTrialEndingSoon ? 'warning' : 'neutral'"
                        variant="subtle"
                        size="sm"
                      >
                        {{ t('trial_badge') }}
                      </UBadge>
                    </div>
                    <p class="max-w-xl text-sm text-muted">
                      {{
                        isTrialEndingSoon
                          ? t('trial_ending_soon_desc', { date: trialEndsAtLabel })
                          : t('trial_unlock_improvement')
                      }}
                    </p>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <UButton to="/settings/ai" color="neutral" variant="ghost" size="sm">
                    {{ t('trial_view_usage') }}
                  </UButton>
                  <UButton
                    to="/settings/billing"
                    :color="isTrialEndingSoon ? 'primary' : 'neutral'"
                    :variant="isTrialEndingSoon ? 'solid' : 'outline'"
                    size="sm"
                  >
                    {{ t('trial_keep_access') }}
                  </UButton>
                </div>
              </div>
            </UCard>

            <DashboardDataSyncStatusCard v-if="integrationStore.syncingData" />

            <UButton
              v-if="!showMore"
              color="neutral"
              variant="outline"
              size="lg"
              block
              trailing-icon="i-ph-caret-down-bold"
              class="md:hidden"
              @click="showMore = true"
            >
              {{ t('today_more') }}
            </UButton>

            <!-- The background to today's answer: on phones only on request. -->
            <div
              v-if="showSecondaryCards"
              class="grid grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-3"
              :class="{ 'max-md:hidden': !showMore }"
            >
              <div class="flex flex-col gap-3 sm:gap-5 lg:col-span-2">
                <DashboardRecentActivityCard :loading="isMissing('activity')" />
                <LazyDashboardMonthlyComparisonCard v-if="canUseDashboardActions" />
              </div>
              <div class="flex flex-col gap-3 sm:gap-5">
                <DashboardAthleteProfileCard
                  :today-nutrition="todayNutrition"
                  :today="dayKey"
                  :events="dashboardEvents"
                  :pmc-data="dashboardPmcData"
                  :pmc-loading="loadingDashboardPmc || isMissing('pmc')"
                  @open-wellness="openWellnessModal"
                  @open-training-load="openTrainingLoadModal"
                  @refresh-nutrition="fetchTodayNutrition"
                />
                <DashboardPerformanceScoresCard
                  ref="performanceScoresCard"
                  :pmc-data="dashboardPmcData"
                  :pmc-loading="loadingDashboardPmc || isMissing('pmc')"
                  @open-score-modal="openScoreModal"
                  @open-training-load="openTrainingLoadModal"
                />
              </div>
            </div>

            <DashboardShareFooterCard />

            <!-- App Info Footer -->
            <div class="flex justify-center pt-8 pb-12 sm:pb-4">
              <UButton
                to="/settings/changelog"
                variant="link"
                color="neutral"
                size="xs"
                :padded="false"
                class="text-muted hover:text-toned transition-colors"
              >
                {{ buildVersionDisplay }}
              </UButton>
            </div>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Wellness Modal -->
  <LazyWellnessModal
    v-if="hasWellnessModalOpened"
    v-model:open="showWellnessModal"
    :date="wellnessModalDate"
    @saved="() => userStore.fetchProfile(true)"
  />

  <!-- Recommendation Modal -->
  <LazyDashboardRecommendationDetailModal
    v-if="hasRecommendationModalOpened"
    v-model:open="showRecommendationModal"
    :recommendation="recommendationStore.todayRecommendation"
  />

  <!-- Score Detail Modal -->
  <LazyScoreDetailModal
    v-if="hasScoreModalOpened"
    v-model="showScoreModal"
    :title="scoreModalData.title"
    :score="scoreModalData.score"
    :explanation="scoreModalData.explanation"
    :analysis-data="scoreModalData.analysisData"
    :color="scoreModalData.color"
  />

  <!-- Training Load Modal -->
  <LazyTrainingLoadModal v-if="hasTrainingLoadModalOpened" v-model:open="showTrainingLoadModal" />

  <!-- Daily Check-in Modal -->
  <LazyDashboardDailyCheckinModal v-if="hasCheckinModalOpened" v-model:open="showCheckinModal" />

  <!-- Share Coach Watts Modal -->
  <LazyDashboardShareCoachWattsModal
    v-if="hasShareCoachWattsModalOpened"
    v-model:open="showShareCoachWattsModal"
  />

  <DashboardTrialEndedModal />
</template>

<script setup lang="ts">
  import {
    canReuseDashboard,
    matchesDashboard,
    dashboardDay,
    dashboardRender,
    type DashboardRender
  } from '~/utils/dashboard-render'
  import { fetchDashboardToday } from '~/utils/dashboard-today'
  import { useTranslate } from '@tolgee/vue'
  import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
  import {
    useDebounceFn,
    useEventListener,
    useLocalStorage,
    useMediaQuery,
    useMounted
  } from '@vueuse/core'
  import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'
  import DashboardTrialEndedModal from '~/components/dashboard/TrialEndedModal.vue'

  const { t } = useTranslate('dashboard')
  const { data: dataCredits } = useDataCredits()
  const { t: setupText } = useTranslate('onboarding')
  const { serverError } = useServerMessage()
  const { trackWidgetClick } = useAnalytics()

  const { formatDate } = useFormat()

  definePageMeta({
    middleware: 'auth'
  })

  const config = useRuntimeConfig()
  const route = useRoute()
  const { formatLocalizedDate } = useLocalizedDate()
  const buildVersionDisplay = computed(
    () =>
      (config.public.buildVersion as string) ||
      `v${config.public.version}+${config.public.buildDate}.${config.public.commitHash}.${config.public.buildCodename}`
  )
  const toast = useToast()

  const integrationStore = useIntegrationStore()
  const {
    status: onboardingStatus,
    connectLater,
    isLoading: onboardingStatusLoading,
    activationComplete,
    showFullSetupHub,
    showCompactSetupCard,
    refresh: refreshOnboardingStatus,
    deferConnection,
    completeActivation,
    startFirstInsight
  } = useOnboardingStatus()
  const userStore = useUserStore()
  const { timezone: athleteZone, localDay, dayKey, actingAs } = useAthleteDay()
  const todayLabel = computed(() => {
    return formatLocalizedDate(localDay.value, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC'
    })
  })
  const { missingFields } = storeToRefs(userStore)

  const recommendationStore = useRecommendationStore()

  const isFirstPage = useNuxtApp().isHydrating
  const pageFetch = usePageFetch()
  const render = useState<DashboardRender | null>('dashboard-render', () => null)
  const { data: session } = useAuth()
  const athleteId = computed(() => actingAs.value || session.value?.user?.id)
  /** Today is known: from the server for the first page, or from an earlier visit. */
  const hasInitialToday = ref(false)
  /** What the server already loaded for this page. */
  const delivered = usePageState<string[]>('today:delivered', () => [])
  const isServersDrawing = ref(import.meta.server || Boolean(isFirstPage))
  /** The server had no answer for this card. It is loading until the browser has asked again. */
  const isMissing = (card: string) => isServersDrawing.value && !delivered.value.includes(card)

  const activityStore = useActivityStore()
  const checkinStore = useCheckinStore()
  const trialAccessTitle = computed(() => {
    const daysRemaining = userStore.trialDaysRemaining || 0
    return typeof t.value === 'function'
      ? t.value('trial_access_remaining', { count: daysRemaining })
      : String(daysRemaining)
  })
  const isTrialEndingSoon = computed(() => {
    const daysRemaining = userStore.trialDaysRemaining || 0
    return daysRemaining > 0 && daysRemaining <= 2
  })
  const trialEndsAtLabel = computed(() => {
    if (!userStore.user?.trialEndsAt) return ''
    return formatDate(userStore.user.trialEndsAt)
  })
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )
  const isOnboarded = computed(() => activationComplete.value)
  const performanceScoresCard = ref<{ refresh: () => Promise<unknown> } | null>(null)

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  async function handleSync() {
    await integrationStore.syncAllData()
    refreshRuns()
  }

  async function handleIngestTaskComplete() {
    integrationStore.syncingData = false
    await integrationStore.fetchStatus()
    await refreshOnboardingStatus()
    await refreshDashboard()
  }

  const todayVersion = useTodayVersion()

  async function refreshCards() {
    todayVersion.value++
    await performanceScoresCard.value?.refresh()
  }

  async function refreshDashboard(withNutrition = nutritionEnabled.value) {
    await Promise.all([
      // Sync delivers fresh profile data server-side; bypass the populated
      // cache so the athlete card reflects post-sync values (CW-852).
      userStore.fetchProfile(true),
      recommendationStore.fetchTodayRecommendation(),
      recommendationStore.fetchTodayWorkout(),
      activityStore.fetchRecentActivity(),
      fetchUpcomingWorkouts(),
      fetchDashboardEvents(),
      fetchDashboardPmc(),
      checkinStore.fetchToday(),
      withNutrition ? fetchTodayNutrition() : Promise.resolve()
    ])
    await refreshCards()
  }

  // A computer that wakes up may have no network yet: each check tries again
  let retryNewDay = false
  useLocalDay(() => {
    if (retryNewDay) void loadNewDay()
  })
  async function loadNewDay(withNutrition = nutritionEnabled.value) {
    retryNewDay = false
    await refreshDashboard(withNutrition)
    retryNewDay = recommendationStore.workoutsFailed
  }

  /** What new activities and workouts change. An import sends many events, so it waits for them. */
  const refreshActivityData = useDebounceFn(async () => {
    if (!hasLoadedDashboardWidgets.value) return
    await refreshSetupProgress()
    await Promise.all([
      userStore.fetchProfile(true),
      recommendationStore.fetchTodayWorkout(),
      activityStore.fetchRecentActivity(),
      fetchUpcomingWorkouts(),
      fetchDashboardEvents(),
      fetchDashboardPmc(),
      nutritionEnabled.value ? fetchTodayNutrition() : Promise.resolve()
    ])
    await refreshCards()
  }, 2000)

  useActivityRealtime(refreshActivityData)
  // Sources without a sync handler of their own, and a workout made here
  for (const task of [
    'ingest-fit-file',
    'ingest-hevy',
    'ingest-rouvy',
    'ingest-liftosaur',
    'ingest-garmin',
    'ingest-wahoo',
    'ingest-polar',
    'ingest-oura',
    'ingest-whoop',
    'ingest-withings',
    'ingest-ultrahuman',
    'generate-ad-hoc-workout'
  ]) {
    onTaskCompleted(task, refreshActivityData)
  }

  async function handleIngestAllComplete(run: {
    resultUnknown?: boolean
    output?: { success?: boolean; failedCount?: number; results?: any[] }
  }) {
    await handleIngestTaskComplete()
    if (run.resultUnknown) return

    // Require an explicit success flag — missing output must not look like a full sync.
    const failedCount = Number(run.output?.failedCount || 0)
    const fullySuccessful = run.output?.success === true && failedCount === 0

    showDashboardProgressToast(
      toast,
      {
        title: fullySuccessful ? t.value('sync_toast_title') : t.value('sync_toast_partial_title'),
        description: fullySuccessful
          ? t.value('sync_toast_description')
          : t.value('sync_toast_partial_description', {
              count: failedCount > 0 ? failedCount : 1
            }),
        color: fullySuccessful ? 'success' : 'warning',
        icon: fullySuccessful ? 'i-ph-check-circle-bold' : 'i-ph-warning-bold',
        duration: 2500
      },
      'dashboard.sync.complete'
    )
  }

  async function handleIngestTaskFailed(run: { status?: string; error?: { message?: string } }) {
    integrationStore.syncingData = false
    await integrationStore.fetchStatus()
    await refreshOnboardingStatus()
    if (run.status === 'CANCELED') return
    toast.add({
      title: t.value('sync_toast_failed_title') || 'Sync Failed',
      description:
        run.error?.message || t.value('sync_toast_failed_description') || 'Data sync failed',
      color: 'error',
      icon: 'i-ph-warning-circle-bold'
    })
  }

  // Listen for sync completion
  onTaskCompleted('ingest-all', handleIngestAllComplete)
  onTaskCompleted('ingest-intervals', handleIngestTaskComplete)
  onTaskCompleted('ingest-strava', handleIngestTaskComplete)

  onTaskFailed('ingest-all', handleIngestTaskFailed, { statuses: GENERATION_FAILURE_STATUSES })
  onTaskFailed('ingest-intervals', handleIngestTaskFailed, {
    statuses: GENERATION_FAILURE_STATUSES
  })
  onTaskFailed('ingest-strava', handleIngestTaskFailed, { statuses: GENERATION_FAILURE_STATUSES })

  // The first profile or recommendation is what completes setup, and only a new status shows it
  async function refreshSetupProgress() {
    if (!activationComplete.value) await refreshOnboardingStatus()
  }
  onTaskCompleted('generate-athlete-profile', refreshSetupProgress)
  onTaskCompleted('recommend-today-activity', refreshSetupProgress)
  onTaskFailed('generate-athlete-profile', refreshSetupProgress)

  const showWelcome = useLocalStorage('dashboard-welcome-banner', true)

  const upcomingWorkouts = usePageState<any[]>('today:upcoming', () => [])
  const upcomingWorkoutsError = ref<string | null>(null)
  const loadingUpcoming = ref(false)
  const showMore = ref(false)
  const isDesktopMd = useMediaQuery('(min-width: 768px)')
  // The server can't measure the screen. It leaves the background cards to phones that ask for them.
  const isPhone = useIsPhoneHint()
  const isMounted = useMounted()
  const showSecondaryCards = computed(
    () => (isMounted.value ? isDesktopMd.value : !isPhone.value) || showMore.value
  )
  const isLoading = ref(true)
  const canUseDashboardActions = computed(
    () =>
      activationComplete.value ||
      onboardingStatus.value?.hasIntegration ||
      onboardingStatus.value?.hasUsableData ||
      false
  )
  const todayNutrition = usePageState<any>('today:nutrition', () => null)
  const nutritionActiveFeed = usePageState<any>('today:feed', () => null)
  const nutritionSettings = usePageState<any>('today:nutrition-settings', () => null)
  const loadingNutrition = ref(false)
  const nutritionFailed = ref(false)
  const dashboardEvents = usePageState<any[] | null>('today:events', () => null)
  const dashboardPmcData = usePageState<any>('today:pmc', () => null)
  const loadingDashboardPmc = ref(false)
  const hasLoadedDashboardWidgets = ref(false)

  const trainingLoadDisplayMode = computed(
    () => userStore.user?.dashboardSettings?.trainingLoad?.displayMode || 'adjusted'
  )

  let eventsRequest = 0
  async function fetchDashboardEvents() {
    const request = ++eventsRequest
    try {
      const events = await pageFetch('/api/events')
      if (request === eventsRequest) dashboardEvents.value = Array.isArray(events) ? events : []
    } catch (error) {
      if (request !== eventsRequest) return
      if (import.meta.server) throw error
      console.error('Failed to fetch dashboard events:', error)
      dashboardEvents.value ??= []
    }
  }

  // A sleeping tab can receive a response before its midnight timer fires.
  function isCurrentDay(date: string) {
    return (
      date === dayKey.value && date === (dashboardDay(athleteZone.value) ?? dashboardDay('UTC'))
    )
  }

  let pmcRequest = 0
  async function fetchDashboardPmc() {
    const request = ++pmcRequest
    const date = dayKey.value
    loadingDashboardPmc.value = !dashboardPmcData.value
    try {
      const data = await pageFetch('/api/performance/pmc', {
        query: { days: 8, displayMode: trainingLoadDisplayMode.value }
      })
      if (request === pmcRequest && isCurrentDay(date)) dashboardPmcData.value = data
    } catch (error) {
      if (request !== pmcRequest || !isCurrentDay(date)) return
      if (import.meta.server) throw error
      console.error('Failed to fetch dashboard PMC:', error)
      dashboardPmcData.value = null
    } finally {
      if (request === pmcRequest) loadingDashboardPmc.value = false
    }
  }

  /** The cards of the page, apart from those that load their own data. */
  const cardLoads: Record<string, () => Promise<unknown>> = {
    activity: () => activityStore.fetchRecentActivity(),
    upcoming: fetchUpcomingWorkouts,
    events: fetchDashboardEvents,
    pmc: fetchDashboardPmc,
    checkin: () => checkinStore.fetchToday(),
    nutrition: async () => {
      if (nutritionEnabled.value) await fetchTodayNutrition()
    }
  }

  async function loadDashboardWidgets(reuseToday = false) {
    if (showFullSetupHub.value || hasLoadedDashboardWidgets.value) {
      return
    }

    hasLoadedDashboardWidgets.value = true
    const fresh = reuseToday ? delivered.value : []
    const work = Promise.all([
      !reuseToday &&
        recommendationStore.fetchTodayRecommendation({ background: hasInitialToday.value }),
      !reuseToday && recommendationStore.fetchTodayWorkout(),
      ...Object.entries(cardLoads).map(([name, load]) => !fresh.includes(name) && load())
    ])
    // From here on each card's own load says so
    isServersDrawing.value = false
    await work
  }

  watch([localDay, athleteId], () => {
    if (!hasLoadedDashboardWidgets.value && !hasInitialToday.value) return
    hasInitialToday.value = false
    recommendationStore.startDay(dayKey.value, athleteId.value)
    checkinStore.currentCheckin = null
    upcomingWorkouts.value = []
    dashboardPmcData.value = null
    if (!hasLoadedDashboardWidgets.value) return
    // The nutrition has its own watcher below
    void loadNewDay(false)
  })

  let nutritionRequest = 0

  watch([dayKey, nutritionEnabled], () => {
    todayNutrition.value = null
    nutritionActiveFeed.value = null
    nutritionSettings.value = null
    nutritionFailed.value = false
    if (hasLoadedDashboardWidgets.value) void fetchTodayNutrition()
  })

  async function fetchTodayNutrition() {
    const request = ++nutritionRequest
    const date = dayKey.value
    if (!nutritionEnabled.value) {
      loadingNutrition.value = false
      return
    }

    const isCurrent = () => request === nutritionRequest && isCurrentDay(date)

    loadingNutrition.value = true
    try {
      const [nData, sData, feedData] = await Promise.all([
        pageFetch(`/api/nutrition/${date}`),
        pageFetch('/api/profile/nutrition').catch((error: unknown) => {
          console.error('Failed to fetch nutrition settings:', error)
          return null
        }),
        pageFetch('/api/nutrition/active-feed').catch(() => null)
      ])
      if (!isCurrent()) return
      todayNutrition.value = nData
      nutritionActiveFeed.value = feedData
      if (sData) nutritionSettings.value = sData.settings
      nutritionFailed.value = false
    } catch (error: any) {
      if (!isCurrent()) return
      const isMissing = error?.statusCode === 404
      if (import.meta.server && !isMissing) throw error
      nutritionFailed.value = !isMissing
      if (nutritionFailed.value) {
        console.error('Failed to fetch today nutrition:', error)
      }
    } finally {
      // Yesterday's late answer leaves the card loading: the new day is on its way
      if (isCurrent()) loadingNutrition.value = false
    }
  }

  function handleNutritionRefresh() {
    trackWidgetClick('nutrition_fueling', 'refresh')
    return fetchTodayNutrition()
  }

  /** Today's workouts are known already; the cards about food and the next days follow. */
  function onScheduleChanged() {
    if (nutritionEnabled.value) void fetchTodayNutrition()
    void fetchUpcomingWorkouts()
  }

  function onPlanChanged() {
    onScheduleChanged()
    void recommendationStore.fetchTodayWorkout()
    todayVersion.value++
  }

  let upcomingRequest = 0
  async function fetchUpcomingWorkouts() {
    const request = ++upcomingRequest
    loadingUpcoming.value = true
    upcomingWorkoutsError.value = null
    try {
      const { workouts } = (await pageFetch('/api/workouts/planned/upcoming')) as {
        workouts: any[]
      }
      if (request === upcomingRequest && workouts) {
        upcomingWorkouts.value = workouts
      }
    } catch (error: any) {
      if (request !== upcomingRequest) return
      if (import.meta.server) throw error
      console.error('Failed to fetch upcoming workouts:', error)
      upcomingWorkoutsError.value =
        error?.statusMessage || error?.message || t.value('upcoming_workouts_error')
    } finally {
      if (request === upcomingRequest) loadingUpcoming.value = false
    }
  }

  /** The first drawing on the server already has everything, so the page doesn't fill up later. */
  async function loadOnServer() {
    const profile = userStore.profile
    const stamp = dashboardRender(session.value?.user?.id, profile?.id, profile?.timezone)
    delivered.value = []
    const reads = useServerReads()
    const [data] = await Promise.all([
      fetchDashboardToday(useRequestFetch(), connectLater.value),
      integrationStore.fetchStatus(),
      ...Object.entries(cardLoads).map(async ([name, load]) => {
        try {
          if (await reads.isComplete(load)) delivered.value.push(name)
        } catch {
          // The browser loads it again
        }
      }),
      useTodayCards(dayKey.value)
    ])
    if (!data) return
    render.value = stamp
    onboardingStatus.value = data.status
    recommendationStore.startDay(dayKey.value, athleteId.value)
    recommendationStore.setTodayWorkouts(data.workouts)
    recommendationStore.todayRecommendation = data.recommendation
  }

  async function handleConnectLater() {
    await deferConnection()
  }

  async function handleCompleteSetup(valueType = 'dashboard_insight') {
    await completeActivation(valueType)
    await Promise.all([
      recommendationStore.fetchTodayRecommendation(),
      activityStore.fetchRecentActivity(),
      fetchUpcomingWorkouts(),
      checkinStore.fetchToday(),
      nutritionEnabled.value ? fetchTodayNutrition() : Promise.resolve()
    ])
  }

  async function handleViewInsight() {
    const insightPath = onboardingStatus.value?.insightPath
    await handleCompleteSetup()
    if (insightPath) await navigateTo(insightPath)
  }

  const isStartingInsight = ref(false)

  async function handleStartInsight(retry: boolean) {
    isStartingInsight.value = true
    try {
      await startFirstInsight(retry)
    } catch (error) {
      toast.add({
        title: setupText.value('setup_insight_failed_title'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      isStartingInsight.value = false
    }
  }

  // A back/forward cache restore resumes this instance without mounting it again.
  if (import.meta.client) {
    useEventListener(window, 'pagehide', (event) => {
      if (event.persisted) {
        hasInitialToday.value = false
        isLoading.value = true
      }
    })
    useEventListener(window, 'pageshow', (event) => {
      if (event.persisted) window.location.reload()
    })
  }

  function forgetToday() {
    hasInitialToday.value = false
    checkinStore.currentCheckin = null
    clearPageState()
  }

  const CARDS_GRACE_MS = 450

  // Initial data fetch
  async function openToday() {
    try {
      // The store outlives the page: it may still hold the day of an earlier visit.
      if (recommendationStore.startDay(dayKey.value, athleteId.value)) forgetToday()
      // The first drawing equals the server's. Whether it is still true is checked right after.
      const account = session.value?.user
      const current = dashboardRender(
        account?.id,
        actingAs.value || account?.id,
        actingAs.value ? athleteZone.value : account?.timezone
      )
      const reuseToday =
        isFirstPage && hasInitialToday.value && canReuseDashboard(render.value, current)
      if (isFirstPage && !matchesDashboard(render.value, current)) {
        forgetToday()
        onboardingStatus.value = null
        recommendationStore.todayWorkouts = []
        recommendationStore.todayRecommendation = null
        recommendationStore.workoutsLoaded = false
      }
      isLoading.value = !hasInitialToday.value
      const skipFreshSsrRefresh =
        reuseToday && userStore.profileHydratedFromSsr && Boolean(userStore.profile)
      if (skipFreshSsrRefresh) {
        userStore.profileHydratedFromSsr = false
      }
      const accountLoads = Promise.all([
        !(reuseToday && integrationStore.integrationStatus) && integrationStore.fetchStatus(),
        // A profile cached before this visit misses what was added or deleted since,
        // but a profile just hydrated by SSR for this visit does not need a second fetch.
        userStore.fetchProfile(Boolean(userStore.profile) && !skipFreshSsrRefresh),
        !reuseToday && refreshOnboardingStatus()
      ])
      if (hasInitialToday.value) {
        await Promise.all([accountLoads, loadDashboardWidgets(reuseToday)])
        if (isFirstPage && !reuseToday) await refreshCards()
      } else {
        await accountLoads
        // The cards appear together; one slow card doesn't hold up the others
        await withinGrace(loadDashboardWidgets(), CARDS_GRACE_MS)
      }
    } finally {
      isLoading.value = false
      isServersDrawing.value = false
    }
  }

  if (import.meta.server) {
    await loadOnServer()
  }
  hasInitialToday.value =
    recommendationStore.workoutsLoaded &&
    !recommendationStore.workoutsFailed &&
    recommendationStore.todayDay === dayKey.value &&
    recommendationStore.todayAthlete === (athleteId.value ?? null) &&
    Boolean(onboardingStatus.value)
  isLoading.value = !hasInitialToday.value

  onMounted(() => {
    useSetupProgress({ onImported: handleIngestTaskComplete })
    if (isFirstPage) void openToday()
  })

  watch(trainingLoadDisplayMode, () => {
    if (hasLoadedDashboardWidgets.value) {
      void fetchDashboardPmc()
    }
  })

  watch(showFullSetupHub, (needsSetup) => {
    if (!needsSetup && !isLoading.value) void loadDashboardWidgets()
  })

  watch(
    () => onboardingStatus.value?.hasFirstInsight,
    async (ready) => {
      if (ready && onboardingStatus.value?.hasUsableData && !activationComplete.value) {
        await refreshOnboardingStatus()
      }
    }
  )

  // Recommendation state
  const showRecommendationModal = ref(false)
  const hasRecommendationModalOpened = useOpenedOnce(showRecommendationModal)

  // Wellness modal state
  const showWellnessModal = ref(false)
  const hasWellnessModalOpened = useOpenedOnce(showWellnessModal)
  const wellnessModalDate = ref<Date | null>(null)
  watch(showWellnessModal, (open) => {
    if (!open) void refreshActivityData()
  })

  // Score detail modal state
  const showScoreModal = ref(false)
  const hasScoreModalOpened = useOpenedOnce(showScoreModal)
  const scoreModalData = ref<{
    title: string
    score: number | null
    explanation: string | null
    analysisData?: any
    color?: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'cyan'
  }>({
    title: '',
    score: null,
    explanation: null,
    analysisData: undefined,
    color: undefined
  })

  function openRecommendationModal() {
    trackWidgetClick('training_recommendation', 'open_details')
    showRecommendationModal.value = true
  }

  // Wellness modal handlers
  function openWellnessModal() {
    trackWidgetClick('athlete_profile', 'open_wellness')
    const latest = userStore.profile?.latestWellnessDate
    const latestDate = latest ? new Date(latest) : localDay.value
    wellnessModalDate.value = latestDate < localDay.value ? latestDate : localDay.value
    showWellnessModal.value = true
  }

  // Function to open score detail modal
  function openScoreModal(data: any) {
    trackWidgetClick('performance_scores', data.title || 'open_score')
    scoreModalData.value = data
    showScoreModal.value = true
  }

  // Training Load modal
  const showTrainingLoadModal = ref(false)
  const hasTrainingLoadModalOpened = useOpenedOnce(showTrainingLoadModal)

  function openTrainingLoadModal() {
    trackWidgetClick('performance_scores', 'open_training_load')
    showTrainingLoadModal.value = true
  }

  // Daily Check-in Modal
  const showCheckinModal = ref(false)
  const hasCheckinModalOpened = useOpenedOnce(showCheckinModal)
  function openCheckinModal() {
    trackWidgetClick('training_recommendation', 'open_checkin')
    showCheckinModal.value = true
  }

  watch(
    () => route.query.focus,
    async (focus) => {
      if (focus !== 'checkin' && focus !== 'wellness') return

      if (focus === 'checkin') {
        openCheckinModal()
      } else {
        openWellnessModal()
      }

      const nextQuery = { ...route.query }
      delete nextQuery.focus
      await navigateTo({ path: route.path, query: nextQuery }, { replace: true })
    },
    { immediate: true }
  )

  // Share Coach Watts modal
  const showShareCoachWattsModal = ref(false)
  const hasShareCoachWattsModalOpened = useOpenedOnce(showShareCoachWattsModal)
  const { openReleaseModal } = useReleaseNotes()
  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const dashboardOverflowItems = computed(() => {
    const items: Array<{
      label: string
      icon?: string
      to?: string
      onSelect?: () => void
    }> = [
      {
        label: t.value('share_footer_button'),
        icon: 'i-ph-heart-bold',
        onSelect: () => {
          showShareCoachWattsModal.value = true
        }
      },
      {
        label: t.value('navbar_tasks'),
        icon: 'i-ph-queue-bold',
        onSelect: () => {
          toggleTriggerMonitor()
        }
      },
      {
        label: t.value('navbar_notifications'),
        icon: 'i-ph-bell-bold',
        to: '/notifications'
      },
      {
        label: t.value('navbar_whats_new'),
        icon: 'i-ph-megaphone-bold',
        onSelect: () => {
          void openReleaseModal()
        }
      },
      {
        label: t.value('header_upload'),
        icon: 'i-ph-upload-simple-bold',
        to: '/workouts/upload'
      }
    ]

    return [items]
  })

  if (import.meta.client && !isFirstPage) {
    const opened = openToday()
    const cards = useTodayCards(dayKey.value)
    if (!hasInitialToday.value) await withinGrace(Promise.all([opened, cards]))
  }

  useHead({
    title: computed(() => t.value('dashboard_title')),
    meta: [
      {
        name: 'description',
        content:
          'Your training overview, recovery status, and personalized AI coaching recommendations.'
      },
      { property: 'og:title', content: 'Dashboard | Coach Watts' },
      {
        property: 'og:description',
        content:
          'Your training overview, recovery status, and personalized AI coaching recommendations.'
      }
    ]
  })
</script>
