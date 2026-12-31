<template>
  <UDashboardPanel id="nutrition-strategy">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('history_page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="nutritionOverflowItems">
            <DashboardTriggerMonitorButton />

            <UButton
              to="/nutrition/history"
              icon="i-ph-clock-counter-clockwise-bold"
              color="neutral"
              variant="outline"
              size="sm"
              :aria-label="t('nav_history')"
            >
              <span class="hidden md:inline">{{ t('nav_history') }}</span>
            </UButton>

            <UButton
              icon="i-ph-arrows-clockwise-bold"
              color="neutral"
              variant="outline"
              size="sm"
              :loading="isRefreshing"
              :aria-label="t('nav_refresh')"
              @click="refreshByHand"
            >
              <span class="hidden md:inline">{{ t('nav_refresh') }}</span>
            </UButton>

            <UButton
              to="/chat?new=1"
              icon="i-ph-chat-circle-dots-bold"
              color="neutral"
              variant="outline"
              size="sm"
            >
              <span class="hidden md:inline">{{ t('nav_new_chat') }}</span>
              <span class="md:hidden">{{ t('nav_chat') }}</span>
            </UButton>

            <template #mobile>
              <LayoutNavbarIconButton
                icon="i-ph-arrows-clockwise-bold"
                :label="t('nav_refresh')"
                :loading="isRefreshing"
                @click="refreshByHand"
              />
            </template>
          </LayoutPageNavbarActions>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ t('branding_title') }}
        </h1>

        <UTabs v-model="activeNutritionTab" :items="tabs" class="w-full">
          <template #strategy>
            <div class="space-y-4 pt-4">
              <UAlert
                v-if="warnings.length > 0"
                color="warning"
                variant="soft"
                icon="i-ph-warning-bold"
                :title="t('load_partial_title')"
                :description="warnings.join(' ')"
                :actions="[
                  {
                    label: t('nav_refresh'),
                    color: 'neutral',
                    variant: 'outline',
                    onClick: refresh
                  }
                ]"
              />

              <div class="flex flex-col gap-4 lg:grid lg:grid-cols-5 lg:items-start">
                <div class="contents lg:col-span-3 lg:flex lg:flex-col lg:gap-4">
                  <section class="order-1 rounded-xl border border-default bg-default p-4 sm:p-5">
                    <NutritionNextFueling
                      :feed="activeFeed"
                      :loading="loadingActiveFeed && !activeFeed"
                      @log="logFood"
                      @ideas="openAiHelper"
                      @stale="refreshActiveFeed"
                    />
                  </section>

                  <section
                    v-if="dayNutrition || dayLoading"
                    class="order-3 rounded-xl border border-default bg-default p-4 sm:p-5"
                  >
                    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <h2 class="text-base font-semibold text-highlighted whitespace-nowrap">
                        {{ t('today_timeline') }}
                      </h2>
                      <div class="flex shrink-0">
                        <UButton
                          icon="i-ph-sparkle-bold"
                          color="neutral"
                          variant="ghost"
                          size="sm"
                          @click="logWithAi({ type: 'DAILY_BASE' })"
                        >
                          {{ t('log_with_ai') }}
                        </UButton>
                        <UButton
                          :to="`/nutrition/${today}`"
                          trailing-icon="i-ph-arrow-right-bold"
                          color="neutral"
                          variant="ghost"
                          size="sm"
                        >
                          {{ t('day_details') }}
                        </UButton>
                      </div>
                    </div>
                    <USkeleton v-if="!dayNutrition" class="h-64 w-full" />
                    <template v-else>
                      <NutritionFuelingTimeline
                        v-if="timeline.length"
                        :windows="timeline"
                        :is-locked="dayNutrition.isManualLock"
                        :fuel-state="fuelState"
                        :settings="chartSettings.timeline"
                        compact
                        @add="logFood"
                        @edit="editItem"
                      />
                      <USkeleton v-else-if="dayLoading" class="h-64 w-full" />
                      <p v-else-if="!isPartial" class="text-sm text-muted">
                        {{ t('timeline_empty') }}
                      </p>
                    </template>
                  </section>

                  <NutritionEnergyForecast
                    class="order-5"
                    :points="wavePoints"
                    :journey-events="journeyEvents"
                    :workouts="waveWorkouts"
                    :loading="loadingWave && !wavePoints.length"
                    :highlighted-date="highlightedDate"
                    :settings="chartSettings.horizon"
                    :intake-confidence="intakeConfidence"
                    :workouts-without-start="missingPlannedStartActivities"
                    @open-settings="isHorizonSettingsModalOpen = true"
                  />

                  <UiFold
                    v-if="upcomingPlan?.windows?.length"
                    class="order-6"
                    :title="t('upcoming_plan')"
                    :summary="t('n_windows', { count: upcomingPlan.windows.length })"
                  >
                    <NutritionUpcomingFuelingFeed
                      :windows="upcomingPlan.windows"
                      :day-totals="upcomingPlan.days"
                      @suggest="openAiHelperForWindow"
                      @export-grocery="showGroceryList = true"
                    />
                  </UiFold>
                </div>

                <div class="contents lg:col-span-2 lg:flex lg:flex-col lg:gap-4">
                  <section
                    v-if="dayNutrition || dayLoading"
                    class="order-2 rounded-xl border border-default bg-default p-4 sm:p-5"
                  >
                    <div class="mb-2 flex items-baseline justify-between gap-3">
                      <h2 class="text-base font-semibold text-highlighted">
                        {{ t('today_so_far') }}
                      </h2>
                      <span class="text-sm text-muted">{{ t('intake_legend') }}</span>
                    </div>
                    <USkeleton v-if="!dayNutrition" class="h-52 w-full" />
                    <NutritionDayIntake
                      v-else
                      :nutrition="dayNutrition"
                      :settings="nutritionSettings"
                      :weight="userStore.currentWeightKg || 75"
                      :fuel-state="fuelState"
                    />
                  </section>

                  <section class="order-4 rounded-xl border border-default bg-default p-4 sm:p-5">
                    <div class="mb-3 flex items-baseline justify-between gap-3">
                      <h2 class="text-base font-semibold text-highlighted">
                        {{ t('periodization_header') }}
                      </h2>
                      <span class="text-sm text-muted">{{ t('week_unit') }}</span>
                    </div>
                    <USkeleton v-if="loadingStrategy && !strategy" class="h-32 w-full" />
                    <template v-else-if="strategy">
                      <NutritionWeeklyFuelingGrid
                        :days="strategy.fuelingMatrix"
                        @hover-day="highlightedDate = $event"
                      />
                    </template>
                    <p v-else class="text-sm text-muted">{{ t('load_error_strategy') }}</p>
                  </section>

                  <UiFold class="order-7" :title="t('hydration_header')" :summary="fluidSummary">
                    <div class="space-y-4">
                      <DashboardHydrationQuickCard
                        v-if="dayNutrition"
                        :nutrition="dayNutrition"
                        :settings="nutritionSettings"
                        :date="today"
                        embedded
                        embedded-plain
                        :show-header="false"
                        :show-journal-button="false"
                        @refresh="refresh"
                      />
                      <p class="text-sm text-toned">{{ hydrationAdvice }}</p>
                      <div v-if="strategy?.showHydrationFlushPrompt" class="space-y-2">
                        <p class="text-sm text-warning">{{ t('fluid_flush_prompt') }}</p>
                        <UButton
                          size="sm"
                          color="neutral"
                          variant="outline"
                          @click="resetHydrationDebt"
                        >
                          {{ t('hydration_reset_button') }}
                        </UButton>
                      </div>
                    </div>
                  </UiFold>

                  <UiFold class="order-8" :title="t('recent_fueling')" :summary="recentSummary">
                    <NutritionRecentFueling :items="activeFeed?.recentItems ?? []" />
                  </UiFold>

                  <UiFold
                    class="order-9"
                    :title="t('recovery_context')"
                    :summary="
                      nutritionRecoveryItems.length ? String(nutritionRecoveryItems.length) : ''
                    "
                  >
                    <div class="divide-y divide-default">
                      <button
                        v-for="item in nutritionRecoveryItems"
                        :key="item.id"
                        type="button"
                        class="flex w-full items-start justify-between gap-3 py-3 text-left"
                        @click="openRecoveryItem(item)"
                      >
                        <span>
                          <span class="block text-sm font-medium text-highlighted">
                            {{ item.label }}
                          </span>
                          <span class="block text-sm text-muted">
                            {{ item.description || item.origin }}
                          </span>
                        </span>
                        <span class="text-sm tabular-nums text-muted">
                          {{ formatDate(item.startAt, 'HH:mm') }}
                        </span>
                      </button>
                    </div>
                    <p v-if="!nutritionRecoveryItems.length" class="text-sm text-muted">
                      {{ t('recovery_empty') }}
                    </p>
                    <UButton
                      class="mt-3"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      icon="i-ph-plus-bold"
                      @click="openCreateRecoveryEvent"
                    >
                      {{ t('log_event') }}
                    </UButton>
                  </UiFold>

                  <UiFold
                    v-if="weekOverview"
                    class="order-10"
                    :title="t('summary_header')"
                    :summary="weekOverview"
                  >
                    <p class="max-w-prose text-base text-default">{{ weekOverview }}</p>
                  </UiFold>
                </div>
              </div>
            </div>
          </template>

          <template #plan>
            <div class="pt-4">
              <ClientOnly>
                <NutritionWeeklyPlanDashboard
                  ref="planDashboard"
                  :start-date="weekStartDate"
                  :end-date="weekEndDate"
                  :generating="generatingPlan"
                  @generate-draft="generatePlan"
                  @open-grocery="showGroceryList = true"
                  @suggest-window="openAiHelperForWindow"
                  @plan-changed="refresh"
                  @prev-week="prevWeek"
                  @next-week="nextWeek"
                />
              </ClientOnly>
            </div>
          </template>
        </UTabs>

        <NutritionGroceryListModal
          v-model:open="showGroceryList"
          :week-start="weekStartDate"
          :week-end="weekEndDate"
        />

        <NutritionFoodItemModal
          v-model:open="showItemModal"
          :nutrition-id="dayNutrition?.id"
          :date="dayNutrition?.date || today"
          :mode="itemModalMode"
          :initial-data="itemModalData"
          @updated="refresh"
        />

        <NutritionFoodAiModal
          v-model:open="showAiHelper"
          :nutrition-id="dayNutrition?.id"
          :date="today"
          :initial-context="aiHelperContext"
          @updated="refresh"
        />

        <NutritionMealRecommendationModal
          v-model:open="showRecommendations"
          :date="recommendationContext.date"
          :target-carbs="recommendationContext.targetCarbs"
          :target-protein="recommendationContext.targetProtein"
          :target-kcal="recommendationContext.targetKcal"
          :window-type="recommendationContext.windowType"
          :window-key="recommendationContext.windowKey"
          :slot-name="recommendationContext.slotName"
          :plan-meal-id="recommendationContext.planMealId"
          :plan-meal-title="recommendationContext.planMealTitle"
          :plan-meal-status="recommendationContext.planMealStatus"
          :plan-meal-saved-at="recommendationContext.planMealSavedAt"
          :planned-workout-ids="recommendationContext.plannedWorkoutIds"
          :window-assignments="recommendationContext.windowAssignments"
          :day-target-carbs="recommendationContext.dayTargetCarbs"
          :day-planned-carbs="recommendationContext.dayPlannedCarbs"
          :current-assigned-carbs="recommendationContext.currentAssignedCarbs"
          @updated="onRecommendationUpdated"
        />
      </div>
    </template>
  </UDashboardPanel>

  <NutritionHorizonSettingsModal v-model:open="isHorizonSettingsModalOpen" />
  <RecoveryContextSlideover
    :open="isRecoveryContextOpen"
    :item="selectedRecoveryItem"
    :create-mode="isRecoveryCreateMode"
    @update:open="isRecoveryContextOpen = $event"
    @saved="refresh"
    @deleted="refresh"
  />
</template>

<script setup lang="ts">
  import { chartAlpha } from '~/utils/chart-colors'
  import { format, parseISO, addDays, startOfWeek, subDays } from 'date-fns'
  import { useTranslate } from '@tolgee/vue'
  import RecoveryContextSlideover from '~/components/recovery/RecoveryContextSlideover.vue'
  import { getCalendarActivities } from '~/utils/calendar'
  import { createLatestRequest } from '~/utils/latest-request'
  import {
    getPlannedWorkoutsWithMissingStartTime,
    mealTypeForWindow
  } from '~/utils/nutrition-timeline'
  import NutritionHorizonSettingsModal from '~/components/nutrition/NutritionHorizonSettingsModal.vue'
  import type { RecoveryContextItem } from '~/types/recovery-context'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('nutrition')
  const toast = useToast()
  const { trackNutritionView, trackTabFilterChange } = useAnalytics()
  const activeNutritionTab = ref('0')

  definePageMeta({
    middleware: ['auth', 'nutrition-enabled'],
    layout: 'default'
  })

  useHead({
    title: computed(() => t.value('page_title')),
    meta: [
      {
        name: 'description',
        content: computed(() => t.value('meta_description'))
      }
    ]
  })

  const tabs = computed(() => [
    { label: t.value('tab_today'), icon: 'i-ph-fork-knife-bold', slot: 'strategy' },
    { label: t.value('range_week'), icon: 'i-ph-calendar-dots-bold', slot: 'plan' }
  ])

  const { formatDate, formatDateUTC, getUserLocalDate } = useFormat()
  const currentDateKey = () => formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
  const today = ref(currentDateKey())
  const fetchPage = usePageFetch()
  let sharedWaveCalendarPromise: Promise<any> | null = null
  let sharedWaveCalendarRangeKey = ''

  function getSharedWaveCalendar(): Promise<any> {
    const { startDate, endDate } = getWaveDateRange()
    const rangeKey = `${startDate}|${endDate}`
    if (!sharedWaveCalendarPromise || sharedWaveCalendarRangeKey !== rangeKey) {
      sharedWaveCalendarRangeKey = rangeKey
      sharedWaveCalendarPromise = fetchPage('/api/calendar', {
        query: { startDate, endDate }
      })
    }
    return sharedWaveCalendarPromise!
  }

  const {
    nutrition: dayNutrition,
    settings: nutritionSettings,
    loading: dayLoading,
    error: dayError,
    isPartial,
    timeline,
    fuelState,
    load: loadDay
  } = useNutritionDay(() => today.value, {
    fetchCalendar: () => getSharedWaveCalendar()
  })

  const loadingWave = usePageLoading('nutrition')
  const loadingStrategy = usePageLoading('nutrition')
  const loadingActiveFeed = usePageLoading('nutrition')
  const loadErrors = ref<string[]>([])
  const warnings = computed(() =>
    isPartial.value && !dayLoading.value && !dayError.value
      ? [...loadErrors.value, t.value('detail_partial_warning')]
      : loadErrors.value
  )
  const userStore = useUserStore()
  const generatingPlan = ref(false)
  const planDashboard = ref<any>(null)
  const wavePoints = usePageState<any[]>('nutrition:wavePoints', () => [])
  const intakeConfidence = usePageState<{
    measuredDays: number
    totalDays: number
    ratio: number
    level: string
  } | null>('nutrition:confidence', () => null)

  const journeyEvents = usePageState<any[]>('nutrition:journeyEvents', () => [])
  const waveWorkouts = usePageState<any[]>('nutrition:waveWorkouts', () => [])
  const strategy = usePageState<any>('nutrition:strategy', () => null)
  const activeFeed = usePageState<any>('nutrition:activeFeed', () => null)
  const upcomingPlan = usePageState<any>('nutrition:upcomingPlan', () => null)
  const showGroceryList = ref(false)
  const highlightedDate = ref<string | null>(null)
  const missingPlannedStartActivities = usePageState<any[]>(
    'nutrition:missingPlannedStartActivities',
    () => []
  )
  const selectedRecoveryItem = ref<RecoveryContextItem | null>(null)
  const isRecoveryContextOpen = ref(false)
  const isRecoveryCreateMode = ref(false)

  const isHorizonSettingsModalOpen = ref(false)

  const defaultChartSettings: any = {
    horizon: {
      smooth: true,
      yScale: 'dynamic',
      showMarkers: true,
      showNowLine: true,
      showProjected: true,
      showWorkoutBars: true,
      opacity: 0.1
    },
    timeline: {}
  }

  const chartSettings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.nutritionCharts || {}
    const merged: any = {}
    for (const key in defaultChartSettings) {
      merged[key] = {
        ...defaultChartSettings[key],
        ...(userSettings[key] || {})
      }
    }
    return merged
  })

  const showAiHelper = ref(false)
  const aiHelperContext = ref<any>(null)

  const showItemModal = ref(false)
  const itemModalMode = ref<'add' | 'edit'>('add')
  const itemModalData = ref<any>(null)

  /** A tab can stay open past midnight. An open dialog keeps the day it was opened for. */
  function syncToday() {
    const next = currentDateKey()
    if (next === today.value) return
    if (showItemModal.value || showAiHelper.value || showRecommendations.value) return

    // The week view follows only while it shows the current week, not one the athlete paged to
    const weekOf = (date: Date) => format(startOfWeek(date, { weekStartsOn: 1 }), 'yyyy-MM-dd')
    if (weekOf(baseDate.value) === weekOf(parseISO(today.value))) baseDate.value = parseISO(next)

    today.value = next
    refresh()
  }

  useLocalDay(syncToday)

  function logFood(window: any) {
    syncToday()
    itemModalMode.value = 'add'
    const meals = window?.meals ?? (window?.slotName ? [window.slotName] : [])
    itemModalData.value = {
      mealType: mealTypeForWindow({ type: window?.type, meals }),
      mealChosen: meals.length > 0
    }
    showItemModal.value = true
  }

  function logWithAi(window: any) {
    syncToday()
    aiHelperContext.value = {
      mealType: mealTypeForWindow(window),
      mealChosen: Boolean(window?.meals?.length)
    }
    showAiHelper.value = true
  }

  function editItem(item: any) {
    itemModalMode.value = 'edit'
    itemModalData.value = item
    showItemModal.value = true
  }

  const showRecommendations = ref(false)
  const recommendationContext = ref({
    date: today.value,
    targetCarbs: 0,
    targetProtein: 0,
    targetKcal: 0,
    windowType: '',
    windowKey: '',
    slotName: '',
    planMealId: null as string | null,
    planMealTitle: '',
    planMealStatus: '',
    planMealSavedAt: undefined as string | null | undefined,
    plannedWorkoutIds: [] as string[],
    windowAssignments: [] as any[],
    dayTargetCarbs: 0,
    dayPlannedCarbs: 0 as number | undefined,
    currentAssignedCarbs: 0
  })
  const baseDate = ref(parseISO(today.value))
  const weekStartDate = computed(() =>
    format(startOfWeek(baseDate.value, { weekStartsOn: 1 }), 'yyyy-MM-dd')
  )
  const weekEndDate = computed(() =>
    format(addDays(parseISO(weekStartDate.value), 6), 'yyyy-MM-dd')
  )

  function prevWeek() {
    baseDate.value = subDays(baseDate.value, 7)
  }

  function nextWeek() {
    baseDate.value = addDays(baseDate.value, 7)
  }

  const isRefreshing = ref(false)
  async function refreshByHand() {
    isRefreshing.value = true
    try {
      await refresh()
    } finally {
      isRefreshing.value = false
    }
  }

  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const nutritionOverflowItems = computed(() => [
    [
      {
        label: t.value('nav_history'),
        icon: 'i-ph-clock-counter-clockwise-bold',
        to: '/nutrition/history'
      },
      {
        label: t.value('grocery_list'),
        icon: 'i-ph-shopping-cart-bold',
        onSelect: () => (showGroceryList.value = true)
      },
      {
        label: t.value('tasks'),
        icon: 'i-ph-queue-bold',
        onSelect: () => toggleTriggerMonitor()
      }
    ]
  ])

  const journeyEventName = useJourneyEventName()
  const nutritionRecoveryItems = computed<RecoveryContextItem[]>(() =>
    journeyEvents.value.map((event: any) => ({
      id: `recovery:journey:${event.id}`,
      sourceRecordId: event.id,
      kind: 'journey_event',
      sourceType: 'manual_event',
      label: `${journeyEventName(event) ?? t.value('event_fallback')} ${event.severity}/10`,
      description: event.description || t.value('logged_manually'),
      severity: event.severity || null,
      startAt: new Date(event.timestamp).toISOString(),
      endAt: new Date(event.timestamp).toISOString(),
      isRange: false,
      editable: true,
      deletable: true,
      color: chartAlpha('orange', 0.18),
      icon: 'i-ph-heartbeat-bold',
      overlayStyle: 'marker',
      origin: t.value('logged_manually'),
      category: event.category || null,
      metadata: {
        eventType: event.eventType,
        metabolicSnapshot: event.metabolicSnapshot
      }
    }))
  )

  function openRecoveryItem(item: RecoveryContextItem) {
    selectedRecoveryItem.value = item
    isRecoveryCreateMode.value = false
    isRecoveryContextOpen.value = true
  }

  function openCreateRecoveryEvent() {
    selectedRecoveryItem.value = null
    isRecoveryCreateMode.value = true
    isRecoveryContextOpen.value = true
  }

  function getWaveDateRange() {
    const dateKeys = wavePoints.value
      .map((p: any) => p?.dateKey)
      .filter((key: any) => typeof key === 'string')
      .sort()

    if (dateKeys.length > 0) {
      return {
        startDate: dateKeys[0],
        endDate: dateKeys[dateKeys.length - 1]
      }
    }

    return {
      startDate: format(addDays(parseISO(today.value), -1), 'yyyy-MM-dd'),
      endDate: format(addDays(parseISO(today.value), 3), 'yyyy-MM-dd')
    }
  }

  async function refreshMissingStartTimeWarning() {
    try {
      const calendarData = await getSharedWaveCalendar()
      missingPlannedStartActivities.value = getPlannedWorkoutsWithMissingStartTime(
        getCalendarActivities(calendarData)
      )
    } catch (error) {
      console.error('Failed to evaluate planned workouts without start time:', error)
      missingPlannedStartActivities.value = []
    }
  }

  // An earlier request for the same part can answer after a later one.
  const requests: Record<string, ReturnType<typeof createLatestRequest<string>>> = {}
  function beginRequest(url: string) {
    requests[url] ??= createLatestRequest(() => url)
    return requests[url].begin()
  }

  /** Every part shows as soon as it is there; a failed part leaves the others in place. */
  async function loadPart(
    url: string,
    errorKey: string,
    isLoading: Ref<boolean> | null,
    apply: (result: any) => void
  ) {
    const isLatest = beginRequest(url)
    if (isLoading) isLoading.value = true
    try {
      const result = await fetchPage(url)
      if (isLatest()) apply(result)
    } catch (error) {
      if (import.meta.server) throw error
      console.error(`Failed to load ${url}:`, error)
      if (!isLatest()) return
      apply(null)
      loadErrors.value.push(t.value(errorKey))
    } finally {
      if (isLoading && isLatest()) isLoading.value = false
    }
  }

  /** The window on screen ran out. What is shown stays when the new one can't be loaded. */
  async function refreshActiveFeed() {
    // The load that is under way brings the current window
    if (loadingActiveFeed.value) return
    const isLatest = beginRequest('/api/nutrition/active-feed')
    try {
      const feed = await $fetch<any, string & {}>('/api/nutrition/active-feed')
      if (!isLatest()) return
      activeFeed.value = feed
      const failure = t.value('load_error_feed')
      loadErrors.value = loadErrors.value.filter((message) => message !== failure)
    } catch (error) {
      console.error('Failed to refresh the next fueling window:', error)
    }
  }

  async function refresh() {
    sharedWaveCalendarPromise = null
    loadErrors.value = []
    await loadAll([
      loadPart('/api/nutrition/active-feed', 'load_error_feed', loadingActiveFeed, (feed) => {
        activeFeed.value = feed
      }),
      loadDay().then(() => {
        if (dayError.value) loadErrors.value.push(dayError.value)
      }),
      loadPart('/api/nutrition/strategy', 'load_error_strategy', loadingStrategy, (result) => {
        strategy.value = result
      }),
      loadPart(
        '/api/nutrition/extended-wave?daysAhead=3',
        'load_error_wave',
        loadingWave,
        (wave) => {
          wavePoints.value = wave?.points || []
          intakeConfidence.value = wave?.intakeConfidence || null
          journeyEvents.value = wave?.journeyEvents || []
          waveWorkouts.value = wave?.workouts || []
        }
      ).then(refreshMissingStartTimeWarning),
      loadPart('/api/nutrition/upcoming-plan', 'load_error_upcoming', null, (plan) => {
        upcomingPlan.value = plan
      })
    ])
  }

  async function onRecommendationUpdated() {
    planDashboard.value?.refresh()
    await refresh()
  }

  async function generatePlan() {
    generatingPlan.value = true
    try {
      await $fetch<any, string & {}>('/api/nutrition/plan/generate', {
        method: 'POST',
        body: { startDate: weekStartDate.value, endDate: weekEndDate.value }
      })

      if (planDashboard.value) {
        planDashboard.value.refresh()
      }
      void refresh()

      toast.add({
        title: t.value('plan_generate_success_title'),
        description: t.value('plan_generate_success_description'),
        color: 'success'
      })
    } catch (e: any) {
      console.error('Failed to generate plan:', e)
      toast.add({
        title: t.value('plan_generate_failed_title'),
        description: serverError(e) || t.value('plan_generate_failed_description'),
        color: 'error'
      })
    } finally {
      generatingPlan.value = false
    }
  }

  onMounted(() => trackNutritionView('index'))
  await usePageLoad('nutrition', refresh)

  watch(activeNutritionTab, (tab) => {
    trackTabFilterChange('nutrition', 'tab', tab === '0' ? 'strategy' : 'plan')
  })

  /** The next fueling window comes without the figures of its day. */
  function dayImpact(context: any, date: string) {
    const day = upcomingPlan.value?.days?.find((candidate: any) => candidate.dateKey === date)
    const feedTarget =
      activeFeed.value?.dateKey === date ? activeFeed.value?.dailyCarbStatus?.target : 0
    return {
      dayTargetCarbs: context.dayTargetCarbs ?? day?.totalCarbs ?? feedTarget ?? 0,
      // Unknown, not zero, while the upcoming plan is missing
      dayPlannedCarbs:
        context.dayPlannedCarbs ?? day?.plannedCarbs ?? (upcomingPlan.value ? 0 : undefined),
      currentAssignedCarbs: context.currentAssignedCarbs ?? context.lockedMeal?.totals?.carbs ?? 0
    }
  }

  /** Null for a meal without the mark, undefined when the window does not show its meal. */
  const savedAtOfMeal = (window: any): string | null | undefined =>
    window.lockedMeal ? (window.lockedMeal.savedAt ?? null) : window.mealSavedAt

  function openAiHelper(context: any) {
    syncToday()
    // If we have targetCarbs and windowType, it's a recommendation request
    if ((context.carbs || context.targetCarbs) && (context.basedOnWindowType || context.type)) {
      recommendationContext.value = {
        date: context.date || today.value,
        targetCarbs: context.carbs || context.targetCarbs,
        targetProtein: context.protein || context.targetProtein || 0,
        targetKcal: context.kcal || context.targetKcal || 0,
        windowType: context.basedOnWindowType || context.type,
        windowKey:
          context.windowKey ||
          context.basedOnWindowKey ||
          context.basedOnWindowType ||
          context.type,
        slotName: context.slotName || context.label || '',
        planMealId: context.planMealId || null,
        planMealTitle: context.mealTitle || context.lockedMeal?.title || '',
        planMealStatus: context.planMealStatus || '',
        planMealSavedAt: savedAtOfMeal(context),
        plannedWorkoutIds: context.plannedWorkoutIds || [],
        windowAssignments: Array.isArray(context.windowAssignments)
          ? context.windowAssignments
          : [],
        // A window planned with the day after counts on the day it is eaten
        ...dayImpact(context, context.planDate ? today.value : context.date || today.value)
      }
      showRecommendations.value = true
      return
    }

    // Otherwise, it's for general AI help/logging
    aiHelperContext.value = {
      type: 'suggestion',
      targetCarbs: context.carbs,
      windowType: context.basedOnWindowType,
      item: context.item
    }
    showAiHelper.value = true
  }

  function openAiHelperForWindow(window: any) {
    syncToday()
    // This is the new recommendation flow
    const dateFromWindow =
      window.dateKey ||
      (typeof window.startTime === 'string' && window.startTime.length >= 10
        ? window.startTime.slice(0, 10)
        : today.value)

    recommendationContext.value = {
      date: dateFromWindow,
      targetCarbs: window.targetCarbs,
      targetProtein: window.targetProtein || 0,
      targetKcal: window.targetKcal || 0,
      windowType: window.type,
      windowKey: window.windowKey || window.type,
      slotName: window.slotName || window.label || '',
      planMealId: window.planMealId || null,
      planMealTitle: window.mealTitle || window.lockedMeal?.title || '',
      planMealStatus: window.planMealStatus || '',
      planMealSavedAt: savedAtOfMeal(window),
      plannedWorkoutIds: window.plannedWorkoutIds || [],
      windowAssignments: Array.isArray(window.windowAssignments) ? window.windowAssignments : [],
      dayTargetCarbs: window.dayTargetCarbs || 0,
      dayPlannedCarbs: window.dayPlannedCarbs || 0,
      currentAssignedCarbs: window.currentAssignedCarbs || 0
    }
    showRecommendations.value = true
  }

  // Fluid advice is left out: the fluid balance section has it.
  const weekOverview = computed(() => {
    const days: { state: number }[] = strategy.value?.fuelingMatrix ?? []
    if (!days.length) return ''
    const count = days.filter((day) => day.state >= 2).length
    const alert = strategy.value.symptomAlert
    // A fatigue alert raises the targets, so "no extra carbs" would contradict it.
    const hasDays = count > 0 || alert !== 'fatigue'
    return [
      hasDays && t.value('week_overview', { count }),
      alert && t.value(`week_overview_${alert}`)
    ]
      .filter(Boolean)
      .join(' ')
  })

  const hydrationAdvice = computed(() => {
    if (!strategy.value) return t.value('hydration_advice_unavailable')
    const debt = strategy.value.hydrationDebt
    if (debt > 2000) return t.value('hydration_advice_severe')
    if (debt > 1500) return t.value('hydration_advice_high')
    if (debt > 500) return t.value('hydration_advice_moderate')
    return t.value('hydration_advice_optimal')
  })

  const fluidSummary = computed(() => {
    const debt = strategy.value?.hydrationDebt
    if (debt == null) return ''
    const level = { red: 'hydration_level_high', yellow: 'hydration_level_moderate' }[
      strategy.value.hydrationStatus as string
    ]
    if (!level) return t.value('hydration_level_balanced')
    return `${t.value('hydration_status_debt')}: ${formatNumber(debt / 1000, 1)} L`
  })

  const recentSummary = computed(() => {
    const latest = activeFeed.value?.recentItems?.[0]
    return latest ? `${latest.name} · ${latest.carbs} g` : t.value('no_recent_items')
  })

  async function resetHydrationDebt() {
    try {
      await $fetch<any, string & {}>('/api/nutrition/hydration-reset', { method: 'POST' })
      await refresh()
      toast.add({
        title: t.value('hydration_reset_success_title'),
        description: t.value('hydration_reset_success_description'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Failed to reset hydration debt:', error)
      toast.add({
        title: t.value('hydration_reset_failed_title'),
        description: serverError(error) || t.value('hydration_reset_failed_description'),
        color: 'error'
      })
    }
  }
</script>
