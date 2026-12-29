<template>
  <UDashboardPanel id="fitness">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('branding_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>

            <USelect
              v-model="selectedPeriod"
              :items="periodOptions"
              size="sm"
              class="w-28 sm:w-32"
              :aria-label="t('overview_period')"
              color="neutral"
              variant="outline"
            />
            <UDropdownMenu :items="menuItems" :content="{ align: 'end' }">
              <UButton
                icon="i-ph-dots-three-bold"
                color="neutral"
                variant="ghost"
                size="sm"
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              />
            </UDropdownMenu>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <ClientOnly>
        <template #fallback>
          <div class="space-y-4 sm:space-y-6">
            <USkeleton class="h-10 w-48" />
            <USkeleton class="h-32 w-full rounded-xl" />
            <USkeleton class="h-72 w-full rounded-xl" />
            <USkeleton class="h-64 w-full rounded-xl" />
          </div>
        </template>
        <div class="relative space-y-4 sm:space-y-6">
          <FitnessSettingsModal v-model:open="isSettingsModalOpen" />
          <FitnessHrvRhrSettingsModal v-model:open="isHrvRhrSettingsModalOpen" />
          <FitnessChartSettingsModal
            v-if="activeMetricSettings"
            :metric-key="activeMetricSettings.key"
            :title="activeMetricSettings.title"
            :open="!!activeMetricSettings"
            :weight-goal="weightGoal"
            @update:open="activeMetricSettings = null"
          />
          <RecoveryContextSlideover
            :open="isRecoveryContextOpen"
            :item="selectedRecoveryItem"
            :create-mode="isRecoveryCreateMode"
            :create-date="selectedRecoveryDate"
            @update:open="isRecoveryContextOpen = $event"
            @saved="handleRecoveryContextChanged"
            @deleted="handleRecoveryContextChanged"
          />

          <!-- Dashboard Branding -->
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ t('branding_title') }}
            </h1>
            <UiGarminCredit />
          </div>

          <div
            v-if="isPeriodIncomplete || isPeriodOutdated"
            class="space-y-2 rounded-xl border border-default bg-default p-4 sm:p-5"
          >
            <p class="text-sm text-muted" role="alert">{{ t('status_error_load_failed') }}</p>
            <UButton size="sm" color="neutral" variant="outline" @click="fetchWellness">
              {{ $t({ key: 'retry', ns: 'common' }) }}
            </UButton>
          </div>

          <FitnessToday
            v-if="!isPeriodIncomplete || allWellness.length"
            :wellness="allWellness"
            :loading="loading"
            :baseline-days="hrvSettings.baselineDays || 30"
            :deviations="hrvSettings.stdDevMultiplier || 1"
            @log="openCreateRecoveryEvent()"
          />

          <FitnessHrvRhrDualChart
            v-if="
              !isPeriodIncomplete &&
              (loading || (periodWellness.length > 0 && hrvSettings.visible !== false))
            "
            :history="allWellness"
            :wellness-data="periodWellness"
            :wellness-events="wellnessEvents"
            :loading="loading"
            :note="hrvNote"
            :plugins="chartPlugins"
            @settings="isHrvRhrSettingsModalOpen = true"
          />

          <FitnessTrendChart
            v-if="showSleepChart && !isPeriodIncomplete"
            metric-key="sleep"
            :title="t('chart_label_sleep')"
            :summary="sleepSummary"
            :loading="loading"
            :data="sleepTrendData"
            :options="chartOptionsByKey.sleep"
            :settings="chartSettings.sleep"
            :plugins="chartPlugins"
            @settings="openChartSettings('sleep', t('chart_label_sleep'))"
          />

          <FitnessSummaryCards
            :loading-f-t-p="loadingFTP"
            :ftp-data="ftpData"
            :loading-p-m-c="loadingPMC"
            :pmc-data="pmcData"
            :ctl-change="ctlChange"
            :current-week-tss="currentWeekTss"
            :avg-weekly-tss="avgWeeklyTss"
            :load-failed="Boolean(ftpError || pmcError) && !loadingFTP && !loadingPMC"
            @retry="retryTraining"
          />

          <RecoveryContextStrip :items="activeRecoveryItems" @select="openRecoveryItem">
            <template #actions>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-ph-plus-bold"
                @click="openCreateRecoveryEvent()"
              >
                {{ t('recovery_log_event') }}
              </UButton>
            </template>
          </RecoveryContextStrip>

          <div class="space-y-3">
            <FitnessTrendChart
              v-for="chart in isPeriodIncomplete ? [] : foldedCharts"
              :key="chart.key"
              fold
              :metric-key="chart.key"
              :title="chart.title"
              :summary="chart.summary"
              :loading="loading"
              :data="chartDataByKey[chart.key]"
              :options="chartOptionsByKey[chart.key]"
              :settings="chartSettings[chart.key]"
              :plugins="chartPlugins"
              @settings="openChartSettings(chart.key, chart.settingsTitle)"
            />

            <UiFold
              v-if="recoveryContextItems.length"
              :title="t('recovery_timeline_title')"
              :summary="t('records_entries', { count: recoveryContextItems.length })"
              section-id="recovery-timeline"
            >
              <RecoveryContextTimeline
                bare
                :items="recoveryContextItems"
                @select="openRecoveryItem"
              />
            </UiFold>

            <UiFold
              v-if="!isPeriodIncomplete && (loading || allWellness.length)"
              :title="t('records_title')"
              :summary="t('records_count', { count: tableWellness.length })"
              open="desktop"
              section-id="records"
            >
              <div class="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <USelect
                  v-model="filterRecovery"
                  :items="recoveryStatusOptions"
                  :placeholder="t('overview_all_status')"
                  :aria-label="t('chart_label_recovery')"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  class="w-full"
                />
                <USelect
                  v-model="filterSleep"
                  :items="sleepQualityOptions"
                  :placeholder="t('overview_all_quality')"
                  :aria-label="t('chart_label_sleep')"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  class="w-full"
                />
              </div>

              <FitnessWellnessTable
                :wellness="paginatedWellness"
                :loading="loading"
                :current-page="currentPage"
                :total-items="tableWellness.length"
                :items-per-page="itemsPerPage"
                @update:page="changePage"
              />
            </UiFold>
          </div>
        </div>
      </ClientOnly>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors, type ChartColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import ChartDataLabels from 'chartjs-plugin-datalabels'
  import FitnessSettingsModal from '~/components/fitness/FitnessSettingsModal.vue'
  import FitnessHrvRhrSettingsModal from '~/components/fitness/FitnessHrvRhrSettingsModal.vue'
  import FitnessChartSettingsModal from '~/components/fitness/FitnessChartSettingsModal.vue'
  import FitnessSummaryCards from '~/components/fitness/FitnessSummaryCards.vue'
  import FitnessToday from '~/components/fitness/FitnessToday.vue'
  import FitnessTrendChart from '~/components/fitness/FitnessTrendChart.vue'
  import FitnessWellnessTable from '~/components/fitness/FitnessWellnessTable.vue'
  import FitnessHrvRhrDualChart from '~/components/fitness/HrvRhrDualChart.vue'
  import RecoveryContextStrip from '~/components/recovery/RecoveryContextStrip.vue'
  import RecoveryContextTimeline from '~/components/recovery/RecoveryContextTimeline.vue'
  import RecoveryContextSlideover from '~/components/recovery/RecoveryContextSlideover.vue'
  import { LBS_TO_KG } from '~/utils/metrics'
  import { inWeightUnit } from '~/utils/weight-chart-units'
  import { minimumBaselineReadings } from '~/utils/recovery-baseline'
  import { trailingDayWindows } from '~/utils/wellness'
  import { calendarDaysBetween } from '#shared/event-dates'
  import { findWeightGoal } from '#shared/goal-current-value'
  import {
    getWellnessEventsForDate,
    wellnessOverlayPlugin,
    withEventDays,
    type WellnessOverlayEvent
  } from '~/utils/wellness-events'
  import type { RecoveryContextItem } from '~/types/recovery-context'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'

  const { t } = useTranslate('fitness')
  const { formatLocalizedDate } = useLocalizedDate()

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    wellnessOverlayPlugin
  )

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  useHead(
    computed(() => ({
      title: t.value('overview_head_title'),
      meta: [{ name: 'description', content: t.value('meta_description') }]
    }))
  )

  const toast = useToast()
  const theme = useTheme()
  const userStore = useUserStore()
  const loading = ref(true)
  const allWellness = ref<any[]>([])
  const currentPage = ref(1)
  const itemsPerPage = 20

  const isSettingsModalOpen = ref(false)
  const isHrvRhrSettingsModalOpen = ref(false)
  const activeMetricSettings = ref<{ key: string; title: string } | null>(null)

  const defaultChartSettings: any = {
    recovery: {
      type: 'line',
      visible: true,
      smooth: true,
      showPoints: false,
      showWellnessEvents: true,
      showDailyCheckins: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    },
    readinessEstimate: {
      type: 'line',
      visible: true,
      smooth: true,
      showPoints: false,
      showWellnessEvents: true,
      showDailyCheckins: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    },
    sleep: {
      type: 'bar',
      visible: true,
      smooth: true,
      showPoints: false,
      showWellnessEvents: true,
      showDailyCheckins: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    },
    hrv: {
      type: 'line',
      visible: true,
      smooth: true,
      showPoints: false,
      showWellnessEvents: true,
      showDailyCheckins: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    },
    restingHr: {
      type: 'line',
      visible: true,
      smooth: true,
      showPoints: false,
      showWellnessEvents: true,
      showDailyCheckins: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    },
    weight: {
      type: 'line',
      visible: true,
      smooth: true,
      showPoints: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    },
    bp: {
      type: 'line',
      visible: true,
      smooth: true,
      showPoints: false,
      opacity: 0.08,
      yScale: 'dynamic',
      yMin: 0
    }
  }

  const chartSettings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.fitnessCharts || {}
    // Ensure every key in defaultChartSettings exists by merging them one by one
    const merged: any = {}
    for (const key in defaultChartSettings) {
      merged[key] = {
        ...defaultChartSettings[key],
        ...(userSettings[key] || {})
      }

      // Automatically enable weight target line if a goal exists and not explicitly set
      if (key === 'weight' && weightGoal.value && userSettings[key]?.showTarget === undefined) {
        merged[key].showTarget = true
      }
    }
    merged.weight = inWeightUnit(merged.weight, userStore.profile?.weightUnits)
    return merged
  })

  const hrvSettings = computed(
    () => userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual ?? {}
  )
  watch(
    () => hrvSettings.value.baselineDays,
    () => void fetchWellness()
  )

  function openChartSettings(key: string, title: string) {
    activeMetricSettings.value = { key, title }
  }

  const ALL_TIME = 3650
  const selectedPeriod = ref<string | number>(30)
  const periodOptions = computed(() => [
    { label: t.value('period_7_days'), value: 7 },
    { label: t.value('period_14_days'), value: 14 },
    { label: t.value('period_30_days'), value: 30 },
    { label: t.value('period_90_days'), value: 90 },
    { label: t.value('period_year_to_date'), value: 'YTD' },
    { label: t.value('period_all_time'), value: ALL_TIME }
  ])

  const {
    items: recoveryContextItems,
    activeToday: activeRecoveryItems,
    refresh: refreshRecoveryContext
  } = useRecoveryContext(selectedPeriod)
  const { localDay, dayKey } = useAthleteDay()
  const trainingLoadDisplayMode = computed(
    () => userStore.user?.dashboardSettings?.trainingLoad?.displayMode || 'adjusted'
  )

  // Period-aware fetching for additional metrics (run in parallel)
  const [
    { data: ftpData, pending: loadingFTP, error: ftpError, refresh: refreshFtp },
    { data: goalsData },
    { data: pmcData, pending: loadingPMC, error: pmcError, refresh: refreshPmc }
  ] = (await Promise.all([
    (useFetch as any)('/api/performance/ftp-evolution', {
      query: computed(() => ({
        includeEstimates: false,
        ...(selectedPeriod.value === 'YTD'
          ? { months: 'YTD' }
          : selectedPeriod.value === ALL_TIME
            ? { months: 'ALL' }
            : { days: selectedPeriod.value })
      }))
    }),
    (useFetch as any)('/api/goals'),
    (useFetch as any)('/api/performance/pmc', {
      query: computed(() => ({
        days: selectedPeriod.value,
        displayMode: trainingLoadDisplayMode.value
      }))
    })
  ])) as any

  // Trend Calculations
  const ctlChange = computed(() => {
    if (!pmcData.value?.data?.length) return 0
    const data = pmcData.value.data
    const current = data[data.length - 1]?.ctl || 0
    const start = pmcData.value.summary?.startCTL ?? 0
    return current - start
  })

  // The last seven days, also when the chosen period is shorter
  const currentWeekTss = computed<number | null>(() => pmcData.value?.summary?.weeklyTSS ?? null)

  const avgWeeklyTss = computed(() => {
    if (!pmcData.value) return null
    if (!pmcData.value.data?.length) return 0
    const data = pmcData.value.data
    const totalTss = data.reduce((sum: number, d: any) => sum + (d.tss || 0), 0)
    const numWeeks = data.length / 7
    return totalTss / (numWeeks || 1)
  })

  const hrvTrend = computed(() => {
    const recent = periodWellness.value
      .filter((w) => w.hrv)
      .toSorted((a, b) => +new Date(a.date) - +new Date(b.date))
    if (recent.length < 2) return 0

    const avgRecent = recent.reduce((sum, w) => sum + w.hrv, 0) / recent.length
    // The readings of the first 7 days are the baseline
    const baselineDays = recent.filter((w) => calendarDaysBetween(recent[0].date, w.date) < 7)
    const avgBaseline = baselineDays.reduce((sum, w) => sum + w.hrv, 0) / baselineDays.length

    if (avgBaseline === 0) return 0
    return ((avgRecent - avgBaseline) / avgBaseline) * 100
  })

  // Filters
  const filterRecovery = ref<string | undefined>(undefined)
  const filterSleep = ref<string | undefined>(undefined)

  // Filter options
  const recoveryStatusOptions = computed(() => [
    { label: t.value('overview_all_status'), value: undefined },
    { label: t.value('overview_excellent_recovery'), value: 'excellent' },
    { label: t.value('overview_good_recovery'), value: 'good' },
    { label: t.value('overview_fair_recovery'), value: 'fair' },
    { label: t.value('overview_poor_recovery'), value: 'poor' }
  ])

  const sleepQualityOptions = computed(() => [
    { label: t.value('overview_all_quality'), value: undefined },
    { label: t.value('overview_excellent_sleep'), value: 'excellent' },
    { label: t.value('overview_good_sleep'), value: 'good' },
    { label: t.value('overview_fair_sleep'), value: 'fair' },
    { label: t.value('overview_poor_sleep'), value: 'poor' }
  ])

  const { formatDateUTC, timezone } = useFormat()

  function getSelectedPeriodRange() {
    const endDate = new Date(localDay.value)
    let startDate: Date

    if (selectedPeriod.value === ALL_TIME) {
      startDate = new Date(0)
    } else if (selectedPeriod.value === 'YTD') {
      startDate = new Date(Date.UTC(endDate.getUTCFullYear(), 0, 1))
    } else {
      const days =
        typeof selectedPeriod.value === 'string'
          ? parseInt(selectedPeriod.value)
          : selectedPeriod.value
      startDate = new Date(endDate)
      startDate.setUTCDate(endDate.getUTCDate() - (days || 30) + 1)
    }

    return { startDate, endDate }
  }

  const wellnessFailed = ref(false)
  /** The first day of what is loaded, and null before anything is. */
  const loadedFrom = ref<number | null>(null)
  /** The day up to which it is loaded. */
  const loadedTo = ref<number | null>(null)
  /** Loaded before the day changed, and the new day could not be loaded. */
  const isPeriodOutdated = computed(
    () =>
      wellnessFailed.value &&
      loadedTo.value !== null &&
      loadedTo.value < +getSelectedPeriodRange().endDate
  )
  /** A longer period than the loaded one would be calculated from a part of its days. */
  const isPeriodIncomplete = computed(
    () =>
      wellnessFailed.value &&
      (loadedFrom.value === null || loadedFrom.value > +getSelectedPeriodRange().startDate)
  )

  // Fetch wellness for the selected period (API accepts startDate/endDate)
  let latestRequest = 0
  async function fetchWellness() {
    const request = ++latestRequest
    loading.value = true
    wellnessFailed.value = false
    // The signed-in cookie is not forwarded here on the server, so load in the browser.
    if (import.meta.server) return
    try {
      const { startDate, endDate } = getSelectedPeriodRange()
      // The usual range and the averages need their whole window, also when a shorter period is shown.
      // A 30-day average of readiness reads estimates that each have 30 days of their own.
      const windowDays = Math.max(hrvSettings.value.baselineDays || 30, 60)
      const baselineStart = new Date(startDate)
      baselineStart.setUTCDate(startDate.getUTCDate() - windowDays)
      const wellness = await $fetch<any, string & {}>('/api/wellness', {
        query: {
          compact: true,
          ...(selectedPeriod.value === ALL_TIME
            ? { allTime: true }
            : { startDate: baselineStart.toISOString() }),
          endDate: endDate.toISOString()
        }
      })

      if (request !== latestRequest) return
      allWellness.value = wellness
      loadedFrom.value = selectedPeriod.value === ALL_TIME ? 0 : +baselineStart
      loadedTo.value = +endDate
    } catch (error) {
      if (request !== latestRequest) return
      wellnessFailed.value = true
      console.error('Error fetching wellness:', error)
      toast.add({
        title: t.value('status_error_title'),
        description: t.value('status_error_load_failed'),
        color: 'error'
      })
    } finally {
      if (request === latestRequest) loading.value = false
    }
  }

  // Computed properties
  const periodWellness = computed(() => {
    const { startDate, endDate } = getSelectedPeriodRange()
    return allWellness.value.filter((w) => {
      const wellnessDate = new Date(w.date)
      return wellnessDate <= endDate && wellnessDate >= startDate
    })
  })

  // The filters narrow the table; the charts show the whole period.
  const tableWellness = computed(() => {
    // Without an ID it is only a weight that was moved to a day without a record.
    let wellness = periodWellness.value.filter((w) => w.id !== null)

    if (filterRecovery.value) {
      wellness = wellness.filter((w) => {
        if (w.recoveryScore == null) return false
        const score = w.recoveryScore
        if (filterRecovery.value === 'excellent') return score > 80
        if (filterRecovery.value === 'good') return score >= 60 && score <= 80
        if (filterRecovery.value === 'fair') return score >= 40 && score < 60
        if (filterRecovery.value === 'poor') return score < 40
        return true
      })
    }

    if (filterSleep.value) {
      wellness = wellness.filter((w) => {
        if (w.sleepHours == null) return false
        const hours = w.sleepHours
        if (filterSleep.value === 'excellent') return hours > 8
        if (filterSleep.value === 'good') return hours >= 7 && hours <= 8
        if (filterSleep.value === 'fair') return hours >= 6 && hours < 7
        if (filterSleep.value === 'poor') return hours < 6
        return true
      })
    }

    return wellness
  })

  const avgHRV = computed(() => {
    const withHRV = periodWellness.value.filter((w) => w.hrv)
    if (withHRV.length === 0) return null
    return withHRV.reduce((sum, w) => sum + w.hrv, 0) / withHRV.length
  })

  const weightGoal = computed<any>(() => findWeightGoal(goalsData.value?.goals))

  const toDisplayWeight = (weightKg: number) => {
    if (userStore.profile?.weightUnits === 'Pounds') {
      return weightKg / LBS_TO_KG
    }
    return weightKg
  }

  const paginatedWellness = computed(() => {
    const start = (currentPage.value - 1) * itemsPerPage
    const end = start + itemsPerPage
    return tableWellness.value.slice(start, end)
  })

  const wellnessEvents = computed<WellnessOverlayEvent[]>(() =>
    withEventDays(recoveryContextItems.value || [], (item) => recoveryItemDay(item, timezone.value))
  )
  const selectedRecoveryItem = ref<RecoveryContextItem | null>(null)
  const isRecoveryContextOpen = ref(false)
  const isRecoveryCreateMode = ref(false)
  const selectedRecoveryDate = ref<string | null>(null)

  function openRecoveryItem(item: RecoveryContextItem) {
    selectedRecoveryItem.value = item
    selectedRecoveryDate.value = item.startAt
    isRecoveryCreateMode.value = false
    isRecoveryContextOpen.value = true
  }

  function openCreateRecoveryEvent(date?: string) {
    selectedRecoveryItem.value = null
    selectedRecoveryDate.value = date || new Date().toISOString()
    isRecoveryCreateMode.value = true
    isRecoveryContextOpen.value = true
  }

  async function handleRecoveryContextChanged() {
    await refreshRecoveryContext()
  }

  // Chart data computations. Averages also read the days before the period, so that they do not
  // depend on it; `shownFrom` is where the period itself starts.
  const chartWellness = computed(() => {
    const { endDate } = getSelectedPeriodRange()
    return allWellness.value
      .filter((w) => new Date(w.date) <= endDate)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  })

  function shownFrom(dates: string[]) {
    const { startDate } = getSelectedPeriodRange()
    const index = dates.findIndex((date) => new Date(date) >= startDate)
    return index === -1 ? dates.length : index
  }

  function wellnessLabels(rows: { date: string }[]) {
    const year = rows[0]?.date.slice(0, 4) !== rows.at(-1)?.date.slice(0, 4)
    return rows.map(({ date }) =>
      formatLocalizedDate(date, {
        month: 'short',
        day: 'numeric',
        year: year ? 'numeric' : undefined,
        timeZone: 'UTC'
      })
    )
  }

  /** A level line at the middle value of the shown readings. */
  function medianDataset(tone: ChartColor, data: any[]) {
    const values = data.filter((value) => value != null).sort((a, b) => a - b)
    if (!values.length) return []
    const middle = Math.floor(values.length / 2)
    const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
    return [
      {
        type: 'line',
        label: t.value('overview_median'),
        data: new Array(data.length).fill(median),
        borderColor: chartAlpha(tone, 0.6),
        backgroundColor: 'transparent',
        borderDash: [8, 3],
        borderWidth: 1.5,
        pointRadius: 0,
        fill: false,
        spanGaps: true
      }
    ]
  }

  const recoveryTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.recoveryScore != null)
    const from = shownFrom(history.map((w) => w.date))
    const recentWellness = history.slice(from)

    const labels = wellnessLabels(recentWellness)

    const settings = chartSettings.value.recovery || defaultChartSettings.recovery

    const datasets: any[] = [
      {
        type: settings.type || 'line',
        label: t.value('overview_recovery_score'),
        data: recentWellness.map((w) => w.recoveryScore),
        borderColor: chartColors.green,
        backgroundColor:
          settings.type === 'bar'
            ? chartColors.green
            : chartAlpha('green', settings.opacity ?? 0.08),
        cubicInterpolationMode: settings.smooth ? 'monotone' : 'default',
        borderRadius: 3,
        tension: settings.smooth ? 0.4 : 0,
        borderWidth: 2,
        pointRadius: settings.showPoints ? 3 : 0,
        pointHoverRadius: 6,
        fill: settings.type === 'line' ? 'origin' : false,
        spanGaps: true
      }
    ]

    const historyDates = history.map((w) => w.date)

    // 7d Rolling Average
    if (settings.show7dAvg) {
      const avgData = trailingDayWindows(history, historyDates, 7)
        .slice(from)
        .map((window) => {
          const sum = window.reduce((acc, curr) => acc + curr.recoveryScore, 0)
          return sum / window.length
        })

      datasets.push({
        type: 'line',
        label: t.value('overview_avg_7d'),
        data: avgData,
        borderColor: chartAlpha('green', 0.4),
        backgroundColor: 'transparent',
        borderDash: [5, 5],
        borderWidth: 2,
        pointRadius: 0,
        tension: settings.smooth ? 0.4 : 0,
        fill: false,
        spanGaps: true
      })
    }

    // 30d Rolling Average (Baseline)
    if (settings.show30dAvg || settings.showStdDev) {
      const windows = trailingDayWindows(history, historyDates, 30).slice(from)
      const avgData = windows.map((window) => {
        const sum = window.reduce((acc, curr) => acc + curr.recoveryScore, 0)
        return sum / window.length
      })

      if (settings.show30dAvg) {
        datasets.push({
          type: 'line',
          label: t.value('overview_avg_30d'),
          data: avgData,
          borderColor: chartAlpha('green', 0.3),
          backgroundColor: 'transparent',
          borderDash: [2, 2],
          borderWidth: 1.5,
          pointRadius: 0,
          tension: settings.smooth ? 0.4 : 0,
          fill: false,
          spanGaps: true
        })
      }

      // 1 Standard Deviation Band
      if (settings.showStdDev) {
        const stdDevData = windows.map((window) => {
          const mean = window.reduce((a, b) => a + b.recoveryScore, 0) / window.length
          const variance =
            window.reduce((a, b) => a + Math.pow(b.recoveryScore - mean, 2), 0) / window.length
          return Math.sqrt(variance)
        })

        const upperBand = avgData.map((avg, i) => avg + (stdDevData[i] || 0))
        const lowerBand = avgData.map((avg, i) => Math.max(0, avg - (stdDevData[i] || 0)))

        datasets.push({
          type: 'line',
          label: t.value('overview_range_upper'),
          data: upperBand,
          borderColor: 'transparent',
          backgroundColor: chartAlpha('green', 0.2),
          pointRadius: 0,
          tension: settings.smooth ? 0.4 : 0,
          fill: false,
          spanGaps: true
        })

        datasets.push({
          type: 'line',
          label: t.value('overview_normal_range'),
          data: lowerBand,
          borderColor: 'transparent',
          backgroundColor: chartAlpha('green', 0.2),
          pointRadius: 0,
          tension: settings.smooth ? 0.4 : 0,
          fill: '-1',
          spanGaps: true
        })
      }
    }

    if (settings.showMedian) {
      datasets.push(
        ...medianDataset(
          'green',
          recentWellness.map((w) => w.recoveryScore)
        )
      )
    }

    // Target Line
    if (settings.showTarget && settings.targetValue !== undefined) {
      datasets.push({
        type: 'line',
        label: t.value('overview_target'),
        data: new Array(labels.length).fill(settings.targetValue),
        borderColor: theme.colors.value.chartMuted,
        borderDash: [2, 2],
        borderWidth: 1,
        pointRadius: 0,
        fill: false,
        spanGaps: true
      })
    }

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets
    }
  })

  const readinessEstimateTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.hrv && w.restingHr)
    const from = shownFrom(history.map((w) => w.date))
    const recentWellness = history.slice(from)

    const labels = wellnessLabels(recentWellness)

    const dates = history.map((w) => w.date)
    const windows = trailingDayWindows(history, dates, 30)
    const estimates = history.map((entry, index) => {
      const window = windows[index]!
      // Against too few readings, mostly its own, every day would look average.
      if (window.length < minimumBaselineReadings(30)) return null

      const hrvWindow = window.map((w) => w.hrv).filter((v) => typeof v === 'number' && v > 0)
      const rhrWindow = window.map((w) => w.restingHr).filter((v) => typeof v === 'number' && v > 0)

      const hrvBaseline = hrvWindow.length
        ? hrvWindow.reduce((sum, v) => sum + v, 0) / hrvWindow.length
        : entry.hrv
      const rhrBaseline = rhrWindow.length
        ? rhrWindow.reduce((sum, v) => sum + v, 0) / rhrWindow.length
        : entry.restingHr

      const hrvDeltaPct = ((entry.hrv - hrvBaseline) / hrvBaseline) * 100
      const rhrDeltaPct = ((entry.restingHr - rhrBaseline) / rhrBaseline) * 100

      const score = 50 + hrvDeltaPct * 1.2 - rhrDeltaPct
      return Math.max(0, Math.min(100, Math.round(score * 10) / 10))
    })

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets: getChartDataset(
        'readinessEstimate',
        dates,
        estimates,
        'green',
        t.value('chart_label_readiness')
      )
    }
  })

  // Helper to build datasets based on per-chart settings, from all readings up to today
  function getChartDataset(
    key: string,
    dates: string[],
    data: any[],
    tone: ChartColor,
    label: string
  ) {
    const settings = chartSettings.value[key] || defaultChartSettings[key] || {}
    const color = chartColors[tone]
    const from = shownFrom(dates)
    const shown = data.slice(from)
    const isBar = settings.type === 'bar'
    const datasets: any[] = [
      {
        type: settings.type || 'line',
        label,
        data: shown,
        borderColor: color,
        backgroundColor: isBar ? color : chartAlpha(tone, settings.opacity ?? 0.08),
        tension: settings.smooth ? 0.4 : 0,
        cubicInterpolationMode: settings.smooth ? 'monotone' : 'default',
        borderWidth: isBar ? 0 : 2,
        borderRadius: isBar ? 3 : 0,
        pointRadius: settings.showPoints ? 3 : 0,
        pointHoverRadius: 6,
        fill: settings.type === 'line' ? 'origin' : false,
        spanGaps: true
      }
    ]

    // 7d Rolling Average
    if (settings.show7dAvg) {
      const avgData = trailingDayWindows(data, dates, 7)
        .slice(from)
        .map((window) => {
          const values = window.filter((value) => value != null)
          if (!values.length) return null
          return values.reduce((acc, curr) => acc + curr, 0) / values.length
        })

      datasets.push({
        type: 'line',
        label: t.value('overview_avg_7d'),
        data: avgData,
        borderColor: chartAlpha(tone, 0.4),
        backgroundColor: 'transparent',
        borderDash: [5, 5],
        borderWidth: 2,
        pointRadius: 0,
        tension: settings.smooth ? 0.4 : 0,
        fill: false,
        spanGaps: true
      })
    }

    // 30d Rolling Average (Baseline)
    if (settings.show30dAvg || settings.showStdDev) {
      const windows = trailingDayWindows(data, dates, 30).slice(from)
      const readings = windows.map((window) => window.filter((value) => value != null))
      const avgData = readings.map((values) =>
        values.length ? values.reduce((acc, curr) => acc + curr, 0) / values.length : null
      )

      if (settings.show30dAvg) {
        datasets.push({
          type: 'line',
          label: t.value('overview_avg_30d'),
          data: avgData,
          borderColor: chartAlpha(tone, 0.3),
          backgroundColor: 'transparent',
          borderDash: [2, 2],
          borderWidth: 1.5,
          pointRadius: 0,
          tension: settings.smooth ? 0.4 : 0,
          fill: false,
          spanGaps: true
        })
      }

      // 1 Standard Deviation Band
      if (settings.showStdDev) {
        const stdDevData = readings.map((values, i) => {
          const mean = avgData[i] ?? 0
          const variance = values.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / values.length
          return Math.sqrt(variance)
        })

        const upperBand = avgData.map((avg, i) =>
          avg === null ? null : avg + (stdDevData[i] || 0)
        )
        const lowerBand = avgData.map((avg, i) =>
          avg === null ? null : Math.max(0, avg - (stdDevData[i] || 0))
        )

        datasets.push({
          type: 'line',
          label: t.value('overview_range_upper'),
          data: upperBand,
          borderColor: 'transparent',
          backgroundColor: chartAlpha(tone, 0.1),
          pointRadius: 0,
          tension: settings.smooth ? 0.4 : 0,
          fill: false,
          spanGaps: true
        })

        datasets.push({
          type: 'line',
          label: t.value('overview_normal_range'),
          data: lowerBand,
          borderColor: 'transparent',
          backgroundColor: chartAlpha(tone, 0.1),
          pointRadius: 0,
          tension: settings.smooth ? 0.4 : 0,
          fill: '-1',
          spanGaps: true
        })
      }
    }

    if (settings.showMedian) datasets.push(...medianDataset(tone, shown))

    // Determine target value: prioritize manual setting, fallback to weight goal for weight chart
    let targetValue = settings.targetValue
    if (
      key === 'weight' &&
      (!targetValue || targetValue === 0) &&
      weightGoal.value?.targetValue !== undefined
    ) {
      targetValue = toDisplayWeight(weightGoal.value.targetValue)
    }

    if (settings.showTarget && targetValue !== undefined) {
      datasets.push({
        type: 'line',
        label: t.value('overview_target'),
        isTarget: true,
        data: new Array(shown.length).fill(targetValue),
        borderColor: theme.colors.value.chartMuted,
        borderDash: [2, 2],
        borderWidth: 1,
        pointRadius: 0,
        fill: false,
        spanGaps: true
      })
    }

    return datasets
  }

  const sleepTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.sleepHours != null)
    const from = shownFrom(history.map((w) => w.date))
    const recentWellness = history.slice(from)

    const labels = wellnessLabels(recentWellness)

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets: getChartDataset(
        'sleep',
        history.map((w) => w.date),
        history.map((w) => w.sleepHours),
        'blue',
        t.value('overview_hours')
      )
    }
  })

  const hrvTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.hrv)
    const from = shownFrom(history.map((w) => w.date))
    const recentWellness = history.slice(from)

    const labels = wellnessLabels(recentWellness)

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets: getChartDataset(
        'hrv',
        history.map((w) => w.date),
        history.map((w) => w.hrv),
        'purple',
        'HRV (rMSSD)'
      )
    }
  })

  const restingHrTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.restingHr)
    const from = shownFrom(history.map((w) => w.date))
    const recentWellness = history.slice(from)

    const labels = wellnessLabels(recentWellness)

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets: getChartDataset(
        'restingHr',
        history.map((w) => w.date),
        history.map((w) => w.restingHr),
        'red',
        t.value('overview_rhr_bpm')
      )
    }
  })

  const weightTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.weight)
    const from = shownFrom(history.map((w) => w.date))
    const recentWellness = history.slice(from)

    const labels = wellnessLabels(recentWellness)

    const weights = history.map((w) => {
      if (userStore.profile?.weightUnits === 'Pounds' && w.weight) {
        return w.weight / LBS_TO_KG
      }
      return w.weight
    })

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets: getChartDataset(
        'weight',
        history.map((w) => w.date),
        weights,
        'orange',
        t.value('weight_trend_label', { unit: userStore.weightUnitLabel })
      )
    }
  })

  const bpTrendData = computed(() => {
    const history = chartWellness.value.filter((w) => w.systolic || w.diastolic)
    const dates = history.map((w) => w.date)
    const recentWellness = history.slice(shownFrom(dates))

    const labels = wellnessLabels(recentWellness)
    const settings = chartSettings.value.bp || defaultChartSettings.bp || {}

    // Each of the two readings gets its own overlays, named after it
    const series = (field: 'systolic' | 'diastolic', tone: ChartColor) => {
      const name = t.value(`overview_${field}`)
      const [readings, ...overlays] = getChartDataset(
        'bp',
        dates,
        history.map((w) => w[field]),
        tone,
        name
      )
      return [
        { ...readings, isReading: true },
        // One target stands for the chart, not for each reading
        ...overlays
          .filter((dataset) => !dataset.isTarget)
          .map((dataset) => ({ ...dataset, label: `${name}: ${dataset.label}` }))
      ]
    }

    const datasets: any[] = [...series('systolic', 'pink'), ...series('diastolic', 'cyan')]

    if (settings.showTarget && settings.targetValue !== undefined) {
      datasets.push({
        type: 'line',
        label: t.value('overview_target'),
        data: new Array(labels.length).fill(settings.targetValue),
        borderColor: theme.colors.value.chartMuted,
        borderDash: [2, 2],
        borderWidth: 1,
        pointRadius: 0,
        fill: false,
        spanGaps: true
      })
    }

    return {
      labels,
      dates: recentWellness.map((w) => w.date),
      datasets
    }
  })

  const chartDataByKey = computed(() => ({
    recovery: recoveryTrendData.value,
    readinessEstimate: readinessEstimateTrendData.value,
    sleep: sleepTrendData.value,
    hrv: hrvTrendData.value,
    restingHr: restingHrTrendData.value,
    weight: weightTrendData.value,
    bp: bpTrendData.value
  }))

  const hasRecoveryChartData = computed(() => (recoveryTrendData.value?.labels?.length || 0) > 0)
  const hasReadinessEstimateChartData = computed(
    () =>
      readinessEstimateTrendData.value?.datasets[0]?.data.some((value: unknown) => value != null) ??
      false
  )
  const hasSleepChartData = computed(() => (sleepTrendData.value?.labels?.length || 0) > 0)
  const hasHrvChartData = computed(() => (hrvTrendData.value?.labels?.length || 0) > 0)
  const hasRestingHrChartData = computed(() => (restingHrTrendData.value?.labels?.length || 0) > 0)
  const hasWeightChartData = computed(() => (weightTrendData.value?.labels?.length || 0) > 0)
  const hasBpChartData = computed(() => (bpTrendData.value?.labels?.length || 0) > 0)

  const showRecoveryChart = computed(
    () =>
      chartSettings.value.recovery?.visible !== false &&
      (loading.value || hasRecoveryChartData.value)
  )
  const showReadinessEstimateChart = computed(
    () =>
      chartSettings.value.readinessEstimate?.visible !== false &&
      (loading.value || hasReadinessEstimateChartData.value)
  )
  const showSleepChart = computed(
    () => chartSettings.value.sleep?.visible !== false && (loading.value || hasSleepChartData.value)
  )
  const showHrvChart = computed(
    () => chartSettings.value.hrv?.visible !== false && (loading.value || hasHrvChartData.value)
  )
  const showRestingHrChart = computed(
    () =>
      chartSettings.value.restingHr?.visible !== false &&
      (loading.value || hasRestingHrChartData.value)
  )
  const showWeightChart = computed(
    () =>
      chartSettings.value.weight?.visible !== false && (loading.value || hasWeightChartData.value)
  )
  const showBpChart = computed(
    () => chartSettings.value.bp?.visible !== false && (loading.value || hasBpChartData.value)
  )

  // Chart options
  const chartPlugins = [ChartDataLabels]

  const baseChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: { top: 18 }
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        titleFont: { size: 12, weight: 500 },
        bodyFont: { size: 12 },
        displayColors: true
      }
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          font: { size: 12, weight: 500 },
          maxTicksLimit: 7,
          maxRotation: 0,
          autoSkip: true
        },
        border: { display: false }
      },
      y: {
        position: 'right' as const,
        grid: {
          drawTicks: false
        },
        ticks: {
          font: { size: 12, weight: 500 },
          maxTicksLimit: 6
        },
        border: { display: false }
      }
    }
  }))

  function getChartOptions(key: string) {
    const opts = JSON.parse(JSON.stringify(baseChartOptions.value))
    const settings = chartSettings.value[key]
    const type = settings.type || 'line'

    // Show legend if any analysis overlays or multi-datasets are active

    const hasOverlays =
      settings.show7dAvg ||
      settings.show30dAvg ||
      settings.showStdDev ||
      settings.showMedian ||
      settings.showTarget ||
      key === 'bp'

    const filteredEvents = wellnessEvents.value.filter((event) => {
      if (!settings.showDailyCheckins && event.kind === 'daily_checkin') return false
      return true
    })

    opts.plugins.legend = {
      display: !!hasOverlays,
      position: 'bottom',
      labels: {
        font: { size: 12, weight: 500 },
        usePointStyle: true,
        boxWidth: 6
      }
    }

    opts.plugins.datalabels = {
      display: (context: any) => {
        if (!settings.showLabels) return false
        // Only the readings: the first dataset, and the second reading of blood pressure
        if (context.datasetIndex !== 0 && !context.dataset.isReading) return false

        // If too many points for the current width, hide labels to avoid overlap
        const numPoints = context.chart.data.labels.length
        const chartWidth = context.chart.width
        if (chartWidth > 0 && chartWidth < numPoints * 40) return false

        return true
      },
      align: 'top' as const,
      anchor: 'end' as const,
      offset: 4,
      font: {
        size: 12,
        weight: 500
      },
      formatter: (value: any) => {
        if (value === null || value === undefined) return ''
        if (key === 'sleep' || key === 'weight') return formatNumber(value, 1)
        return formatNumber(value)
      }
    }

    // Metric specific overrides
    const labelFormatter = (context: any) => {
      const label = context.dataset.label || ''
      const value = context.parsed.y
      if (value === null || value === undefined) return ''

      let unit = ''
      let fixed = 0
      if (key === 'recovery') unit = '%'
      else if (key === 'readinessEstimate') unit = '%'
      else if (key === 'sleep') {
        unit = ' h'
        fixed = 1
      } else if (key === 'hrv') unit = ' ms'
      else if (key === 'restingHr') unit = ' bpm'
      else if (key === 'weight') {
        unit = ' ' + userStore.weightUnitLabel
        fixed = 1
      }

      return `${label}: ${formatNumber(value, fixed)}${unit}`
    }

    opts.plugins.tooltip.callbacks = {
      label: labelFormatter,
      afterBody: (items: any[]) => {
        const chartEntry = (chartDataByKey.value as Record<string, any>)[key]
        const pointDate = chartEntry?.dates?.[items[0]?.dataIndex]
        const events = getWellnessEventsForDate(filteredEvents, pointDate)
        if (!events.length) return ''
        return t.value('overview_recovery_context', {
          events: events.map((event) => event.label).join(', ')
        })
      }
    }

    if (settings.showWellnessEvents !== false) {
      const chartEntry = (chartDataByKey.value as Record<string, any>)[key]
      opts.plugins.wellnessOverlays = {
        events: filteredEvents,
        dateKeys: (chartEntry?.dates || []).map((value: string) =>
          new Date(value).toISOString().slice(0, 10)
        )
      }
    }

    // Determine target value for scaling: prioritize manual setting, fallback to goal
    let targetValue = settings.targetValue
    if (
      key === 'weight' &&
      (!targetValue || targetValue === 0) &&
      weightGoal.value?.targetValue !== undefined
    ) {
      targetValue = toDisplayWeight(weightGoal.value.targetValue)
    }

    if (key === 'recovery' || key === 'readinessEstimate') {
      opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
      opts.scales.y.suggestedMax = settings.yScale === 'fixed' ? 100 : undefined
    } else if (key === 'sleep') {
      opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
      opts.scales.y.suggestedMax = settings.yScale === 'fixed' ? 12 : undefined
      // Bars have to start at zero, or their lengths mislead
      opts.scales.y.beginAtZero = type === 'bar'
    } else if (key === 'hrv') {
      opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
      opts.scales.y.beginAtZero = false
    } else if (key === 'restingHr') {
      opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
      opts.scales.y.beginAtZero = false
    } else if (key === 'weight') {
      opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
      opts.scales.y.beginAtZero = false
      opts.scales.y.ticks.maxTicksLimit = 8
      opts.scales.y.grace = '1%'

      // If showing target, ensure it's visible in dynamic scale
      if (settings.showTarget && targetValue !== undefined && settings.yScale !== 'fixed') {
        const weights = periodWellness.value
          .filter((w) => w.weight)
          .map((w) => {
            if (userStore.profile?.weightUnits === 'Pounds') {
              return w.weight / LBS_TO_KG
            }
            return w.weight
          })
        if (weights.length > 0) {
          const minWeight = Math.min(...weights)
          const maxWeight = Math.max(...weights)
          opts.scales.y.suggestedMin = Math.min(minWeight, targetValue)
          opts.scales.y.suggestedMax = Math.max(maxWeight, targetValue)
        } else {
          opts.scales.y.suggestedMin = targetValue
          opts.scales.y.suggestedMax = targetValue
        }
      }
    } else if (key === 'bp') {
      opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
      opts.scales.y.beginAtZero = false
    }

    return opts
  }

  const CHART_OPTION_KEYS = [
    'recovery',
    'readinessEstimate',
    'sleep',
    'hrv',
    'restingHr',
    'weight',
    'bp'
  ] as const

  const chartOptionsByKey = computed<Record<(typeof CHART_OPTION_KEYS)[number], any>>(() => {
    const map = {} as Record<(typeof CHART_OPTION_KEYS)[number], any>
    for (const key of CHART_OPTION_KEYS) {
      map[key] = getChartOptions(key)
    }
    return map
  })

  watch([filterRecovery, filterSleep], () => {
    currentPage.value = 1
  })

  useClampedPage(currentPage, () => tableWellness.value.length, itemsPerPage)

  watch(
    selectedPeriod,
    () => {
      currentPage.value = 1
      fetchWellness()
    },
    { immediate: true }
  )

  function retryTraining() {
    if (ftpError.value) void refreshFtp()
    if (pmcError.value) void refreshPmc()
  }

  // A page left open overnight
  watch(dayKey, () => {
    void fetchWellness()
    void refreshFtp()
    void refreshPmc()
    void refreshRecoveryContext()
  })

  function changePage(page: number) {
    currentPage.value = page
    document.getElementById('records')?.scrollIntoView({ behavior: 'smooth' })
  }

  const hrvNote = computed(() => {
    if (avgHRV.value === null) return ''
    const average = t.value('hrv_chart_average', { value: formatNumber(avgHRV.value) })
    if (!hrvTrend.value) return average
    const change = `${hrvTrend.value > 0 ? '+' : ''}${formatNumber(hrvTrend.value, 1)}`
    return `${average}, ${t.value('summary_vs_baseline', { change })}`
  })

  const sleepSummary = computed(() => {
    const values = periodWellness.value.flatMap((w) => (w.sleepHours != null ? [w.sleepHours] : []))
    if (!values.length) return ''
    const average = values.reduce((sum, value) => sum + value, 0) / values.length
    return t.value('sleep_average', { value: formatNumber(average, 1) })
  })

  // Latest reading and average of a chart, readable while it is folded.
  function chartSummary(key: string, unit: string, digits = 0) {
    const values: number[] = (
      (chartDataByKey.value as Record<string, any>)[key]?.datasets[0]?.data ?? []
    ).filter((value: unknown) => value != null)
    if (!values.length) return ''
    const average = values.reduce((sum, value) => sum + value, 0) / values.length
    return t.value('chart_summary', {
      latest: `${formatNumber(values.at(-1), digits)}${unit}`,
      average: `${formatNumber(average, digits)}${unit}`
    })
  }

  const foldedCharts = computed(() =>
    [
      {
        key: 'recovery' as const,
        show: showRecoveryChart.value,
        title: t.value('chart_recovery_title'),
        settingsTitle: t.value('chart_label_recovery'),
        summary: chartSummary('recovery', '%')
      },
      {
        key: 'readinessEstimate' as const,
        show: showReadinessEstimateChart.value,
        title: t.value('chart_readiness_title'),
        settingsTitle: t.value('chart_label_readiness'),
        summary: chartSummary('readinessEstimate', '%')
      },
      {
        key: 'hrv' as const,
        show: showHrvChart.value,
        title: t.value('chart_hrv_title'),
        settingsTitle: t.value('chart_label_hrv'),
        summary: chartSummary('hrv', ' ms')
      },
      {
        key: 'restingHr' as const,
        show: showRestingHrChart.value,
        title: t.value('chart_rhr_title'),
        settingsTitle: t.value('chart_label_rhr'),
        summary: chartSummary('restingHr', ' bpm')
      },
      {
        key: 'weight' as const,
        show: showWeightChart.value,
        title: t.value('chart_weight_title'),
        settingsTitle: t.value('chart_label_weight'),
        summary: chartSummary('weight', ` ${userStore.weightUnitLabel}`, 1)
      },
      {
        key: 'bp' as const,
        show: showBpChart.value,
        title: t.value('chart_bp_title'),
        settingsTitle: t.value('chart_label_bp'),
        summary: chartSummary('bp', ' mmHg')
      }
    ].filter((chart) => chart.show)
  )

  const menuItems = computed(() => [
    {
      label: t.value('recovery_page_title'),
      icon: 'i-ph-handshake-bold',
      to: '/recovery'
    },
    {
      label: t.value('nav_customize'),
      icon: 'i-ph-sliders-horizontal-bold',
      onSelect: () => {
        isSettingsModalOpen.value = true
      }
    }
  ])
</script>
