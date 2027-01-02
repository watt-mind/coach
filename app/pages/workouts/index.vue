<template>
  <UDashboardPanel id="workouts">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('index_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="workoutsOverflowItems">
            <DashboardTriggerMonitorButton />

            <USelect
              v-model="selectedPeriod"
              :items="periodOptions"
              size="sm"
              class="hidden w-32 md:block"
              :aria-label="$t({ key: 'period', ns: 'a11y' })"
              color="neutral"
              variant="outline"
            />

            <UButton
              :aria-label="t('log_title')"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-plus-bold"
              @click="showLogActivityModal = true"
            >
              <span class="hidden md:inline">{{ t('log_title') }}</span>
            </UButton>

            <UButton
              :aria-label="t('index_analyze_last_10')"
              :loading="analyzingWorkouts"
              :disabled="loading"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-sparkle-bold"
              @click="
                () => {
                  void analyzeAllWorkouts()
                }
              "
            >
              <span class="hidden md:inline">{{ t('index_analyze_last_10') }}</span>
            </UButton>

            <UButton
              :loading="generatingExplanations"
              color="primary"
              variant="solid"
              icon="i-ph-sparkle-bold"
              size="sm"
              @click="
                () => {
                  void generateExplanations()
                }
              "
            >
              <span class="hidden md:inline">{{ t('index_generate_insights') }}</span>
              <span class="md:hidden">{{ t('index_ai') }}</span>
            </UButton>

            <template #mobile>
              <LayoutNavbarIconButton
                icon="i-ph-sparkle-bold"
                :label="t('index_generate_insights')"
                color="primary"
                variant="solid"
                :loading="generatingExplanations"
                @click="
                  () => {
                    void generateExplanations()
                  }
                "
              />
            </template>
          </LayoutPageNavbarActions>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="relative space-y-4 sm:space-y-6">
        <!-- Dashboard Branding -->
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('index_title') }}
          </h1>
          <UiGarminCredit />
        </div>

        <!-- Main 2:1 Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
          <!-- MAIN COLUMN (Left 2/3) -->
          <div
            class="lg:col-span-2 space-y-4 sm:space-y-6"
            :class="{ 'max-lg:hidden': !showStatistics }"
          >
            <!-- Summary Stats (Mini) -->
            <WorkoutSummary
              :loading="loading"
              :total-workouts="totalWorkouts"
              :analyzed-workouts="analyzedWorkouts"
              :avg-score="avgScore"
              :total-hours="totalHours"
              :trends="summaryTrends"
              @open-metric="openSummaryMetricModal"
            />

            <!-- Score Trend Chart (Primary Visualization) -->
            <WorkoutTrajectoryCard
              :loading="workoutTrendsLoading"
              :data="workoutTrendsData?.workouts || []"
              :settings="chartSettings.performance"
              @settings="
                openChartSettings('performance', t('index_performance_trajectory'), {
                  max: 10,
                  step: 1,
                  showOverlays: false
                })
              "
            />

            <!-- Training Load & Volume Mix -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <WorkoutTrainingLoadCard
                :loading="loading"
                :chart-data="trainingLoadData"
                :chart-options="trainingLoadChartOptions"
                :settings="chartSettings.trainingLoad"
                :stats="trainingLoadStats"
                @settings="
                  openChartSettings('trainingLoad', t('detail_training_load'), {
                    unit: ' pts',
                    max: 500,
                    step: 10,
                    showOverlays: false,
                    defaultType: 'bar'
                  })
                "
              />

              <WorkoutWeeklyVolumeCard
                :loading="loading"
                :chart-data="weeklyVolumeData"
                :chart-options="weeklyVolumeChartOptions"
                :settings="chartSettings.weeklyVolume"
                :stats="weeklyVolumeStats"
                @settings="
                  openChartSettings('weeklyVolume', t('index_weekly_volume'), {
                    unit: 'h',
                    max: 50,
                    step: 1,
                    showOverlays: false,
                    defaultType: 'bar'
                  })
                "
              />
            </div>

            <WorkoutRelativeEffortCard
              v-model:band-preset="relativeEffortBandPreset"
              :chart-data="relativeEffortData"
              :chart-options="relativeEffortChartOptions"
              :settings="chartSettings.relativeEffort"
              :plugins="chartSettings.relativeEffort.showLabels ? [ChartDataLabels] : []"
              :status-class="relativeEffortStatusClass"
              :status-title="relativeEffortStatusTitle"
              :status-message="relativeEffortStatusMessage"
              :current-score="relativeEffortCurrentScore"
              :range-label="relativeEffortRangeLabel"
              :band-label="relativeEffortBandLabel"
              :band-options="relativeEffortBandOptions"
              @settings="
                openChartSettings('relativeEffort', t('index_relative_effort'), {
                  unit: ' pts',
                  max: 500,
                  step: 10,
                  showOverlays: false
                })
              "
              @explain="openRelativeEffortExplain"
            />
          </div>

          <!-- SIDEBAR (Right 1/3) -->
          <div class="space-y-4 sm:space-y-6" :class="{ 'max-lg:hidden': !showStatistics }">
            <!-- Biometric Integrity Radar -->
            <UCard
              :ui="{
                root: 'rounded-xl ',
                body: 'p-4 sm:p-5'
              }"
            >
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-swatches-bold" class="size-4 text-primary" />
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ t('index_execution_balance') }}
                  </h2>
                </div>
              </template>
              <USkeleton v-if="workoutTrendsLoading" class="h-[320px] w-full" />
              <div v-else class="flex justify-center h-[320px]">
                <ClientOnly>
                  <RadarChart
                    :scores="{
                      overall: workoutTrendsData?.summary?.avgOverall ?? null,
                      technical: workoutTrendsData?.summary?.avgTechnical ?? null,
                      effort: workoutTrendsData?.summary?.avgEffort ?? null,
                      pacing: workoutTrendsData?.summary?.avgPacing ?? null,
                      execution: workoutTrendsData?.summary?.avgExecution ?? null
                    }"
                    type="workout"
                    :height="320"
                  />
                </ClientOnly>
              </div>
            </UCard>

            <!-- Scoreboard (Stacked) -->
            <div class="grid grid-cols-1 gap-3">
              <div class="flex items-center gap-2 px-1">
                <UIcon name="i-ph-chart-line-up-bold" class="size-4 text-primary" />
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('index_scoreboard') }}
                </h2>
              </div>
              <ScoreCard
                :title="t('index_overall_quality')"
                :score="workoutTrendsData?.summary?.avgOverall ?? null"
                icon="i-ph-star-bold"
                color="yellow"
                compact
                :explanation="t('index_cross_metric_average')"
                @click="
                  () => {
                    void openWorkoutModal(
                      'Overall Workout Performance',
                      workoutTrendsData?.summary?.avgOverall ?? null,
                      'yellow'
                    )
                  }
                "
              />
              <ScoreCard
                :title="t('index_technical_precision')"
                :score="workoutTrendsData?.summary?.avgTechnical ?? null"
                icon="i-ph-gear-six-bold"
                color="blue"
                compact
                :explanation="t('index_efficiency_form')"
                @click="
                  () => {
                    void openWorkoutModal(
                      'Technical Execution',
                      workoutTrendsData?.summary?.avgTechnical ?? null,
                      'blue'
                    )
                  }
                "
              />
              <ScoreCard
                :title="t('index_effort_discipline')"
                :score="workoutTrendsData?.summary?.avgEffort ?? null"
                icon="i-ph-fire-bold"
                color="red"
                compact
                :explanation="t('index_intensity_vs_plan')"
                @click="
                  () => {
                    void openWorkoutModal(
                      'Effort Management',
                      workoutTrendsData?.summary?.avgEffort ?? null,
                      'red'
                    )
                  }
                "
              />
              <ScoreCard
                :title="t('index_execution_accuracy')"
                :score="workoutTrendsData?.summary?.avgExecution ?? null"
                icon="i-ph-check-circle-bold"
                color="purple"
                compact
                :explanation="t('index_target_adherence')"
                @click="
                  () => {
                    void openWorkoutModal(
                      'Workout Execution',
                      workoutTrendsData?.summary?.avgExecution ?? null,
                      'purple'
                    )
                  }
                "
              />
            </div>

            <!-- Activity Distribution -->
            <WorkoutDistributionCard
              :loading="loading"
              :chart-data="activityDistributionData"
              :chart-options="doughnutChartOptions"
              :settings="chartSettings.distribution"
              :plugins="chartSettings.distribution.showLabels ? [ChartDataLabels] : []"
              @settings="
                openChartSettings('distribution', t('index_volume_distribution'), {
                  showOverlays: false
                })
              "
            />
          </div>

          <!-- The list comes first on small screens, the statistics follow on request -->
          <div class="space-y-4 max-lg:order-first lg:col-span-3">
            <div class="grid grid-cols-3 gap-2 md:grid-cols-4">
              <USelect
                v-model="filterType"
                :aria-label="t('index_filter_sport')"
                :items="activityTypeOptions"
                :placeholder="t('index_filter_sport')"
                size="sm"
                color="neutral"
                variant="outline"
              />
              <USelect
                v-model="filterAnalysis"
                :aria-label="t('index_filter_status')"
                :items="analysisStatusOptions"
                :placeholder="t('index_filter_status')"
                size="sm"
                color="neutral"
                variant="outline"
              />
              <USelect
                v-model="filterSource"
                :aria-label="t('index_filter_source')"
                :items="sourceOptions"
                :placeholder="t('index_filter_source')"
                size="sm"
                color="neutral"
                variant="outline"
              />
              <USelectMenu
                v-if="tagOptions.length > 0"
                v-model="selectedWorkoutTags"
                :aria-label="t('index_filter_tags')"
                :items="tagOptions"
                value-key="value"
                label-key="label"
                multiple
                searchable
                clear
                :placeholder="t('index_filter_tags')"
                size="sm"
                color="neutral"
                variant="outline"
              />
            </div>

            <WorkoutTable
              v-model:current-page="currentPage"
              :workouts="paginatedWorkouts"
              :loading="loading"
              :total-workouts="filteredWorkouts.length"
              @navigate="navigateToWorkout"
            >
              <template #empty-action>
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-ph-plus-bold"
                  :label="t('log_title')"
                  @click="showLogActivityModal = true"
                />
              </template>
            </WorkoutTable>
            <UButton
              class="lg:hidden"
              color="neutral"
              variant="outline"
              size="lg"
              block
              icon="i-ph-chart-bar-bold"
              :trailing-icon="showStatistics ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
              :aria-expanded="showStatistics"
              @click="showStatistics = !showStatistics"
            >
              {{ t('index_show_statistics') }}
            </UButton>
          </div>
        </div>

        <LogActivityModal
          v-model:open="showLogActivityModal"
          :default-type="latestWorkoutType(allWorkouts)"
          @created="refreshAfterLogging"
        />

        <!-- Chart Settings Modal -->
        <ChartSettingsModal
          v-if="activeMetricSettings"
          :metric-key="activeMetricSettings.key"
          :title="activeMetricSettings.title"
          :group-key="'workoutCharts'"
          :unit="activeMetricSettings.unit"
          :max="activeMetricSettings.max"
          :step="activeMetricSettings.step"
          :show-overlays="activeMetricSettings.showOverlays"
          :default-type="activeMetricSettings.defaultType"
          :defaults="defaultChartSettings[activeMetricSettings.key]"
          :open="!!activeMetricSettings"
          @update:open="activeMetricSettings = null"
        />

        <!-- Score Detail Modal -->
        <ScoreDetailModal
          v-model="showModal"
          :title="modalData.title"
          :score="modalData.score"
          :explanation="modalData.explanation"
          :analysis-data="modalData.analysisData"
          :color="modalData.color"
        />

        <UModal
          v-model:open="showRelativeEffortExplain"
          :title="relativeEffortExplainTitle"
          :description="relativeEffortExplainSummary"
        >
          <template #body>
            <dl class="space-y-3">
              <div>
                <dt class="text-xs text-muted">{{ t('index_computation') }}</dt>
                <dd class="mt-0.5 text-sm text-highlighted">
                  {{ relativeEffortExplainComputation }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">{{ t('index_data_window') }}</dt>
                <dd class="mt-0.5 text-sm text-highlighted">{{ relativeEffortExplainWindow }}</dd>
              </div>
            </dl>
          </template>
        </UModal>

        <UModal
          v-model:open="showSummaryMetricModal"
          :title="selectedSummaryMetricConfig.title"
          :description="selectedSummaryMetricConfig.description"
        >
          <template #body>
            <dl class="grid grid-cols-2 gap-x-4 gap-y-3">
              <div>
                <dt class="text-xs text-muted">{{ t('index_current_period') }}</dt>
                <dd class="mt-0.5 text-2xl font-semibold tabular-nums text-highlighted">
                  {{ selectedSummaryMetricComparison.currentLabel }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">{{ t('index_previous_period') }}</dt>
                <dd class="mt-0.5 text-2xl font-semibold tabular-nums text-highlighted">
                  {{ selectedSummaryMetricComparison.previousLabel }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">{{ t('index_trend') }}</dt>
                <dd class="mt-0.5 text-sm text-highlighted">
                  {{ selectedSummaryMetricComparison.percentDeltaLabel }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">{{ t('index_absolute_delta') }}</dt>
                <dd class="mt-0.5 text-sm text-highlighted">
                  {{ selectedSummaryMetricComparison.absoluteDeltaLabel }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">{{ t('index_comparison_window') }}</dt>
                <dd class="mt-0.5 text-sm text-highlighted">{{ summaryWindowLabel }}</dd>
              </div>
            </dl>
          </template>
        </UModal>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { hasExplanationPeriod } from '~/utils/score-explanations'
  import { addDays, dayKey, getPeriodWindow, weekStartMonday } from '~/utils/period-window'
  import { sportFamily } from '#shared/sport-family'
  import { getStressScore } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'

  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    BarController,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'
  import { analyzeAllIdleToast } from '~/utils/analyze-all-toast'
  import WorkoutSummary from '~/components/workouts/WorkoutSummary.vue'
  import { latestWorkoutType, useWorkoutTypeOptions } from '~/composables/useWorkoutTypeOptions'
  import LogActivityModal from '~/components/workouts/LogActivityModal.vue'
  import WorkoutTable from '~/components/workouts/WorkoutTable.vue'
  import RadarChart from '~/components/RadarChart.vue'
  import ScoreCard from '~/components/ScoreCard.vue'
  import ChartSettingsModal from '~/components/charts/ChartSettingsModal.vue'
  import WorkoutTrajectoryCard from '~/components/workouts/WorkoutTrajectoryCard.vue'
  import WorkoutTrainingLoadCard from '~/components/workouts/WorkoutTrainingLoadCard.vue'
  import WorkoutWeeklyVolumeCard from '~/components/workouts/WorkoutWeeklyVolumeCard.vue'
  import WorkoutRelativeEffortCard from '~/components/workouts/WorkoutRelativeEffortCard.vue'
  import WorkoutDistributionCard from '~/components/workouts/WorkoutDistributionCard.vue'
  import ChartDataLabels from 'chartjs-plugin-datalabels'
  import { fetchAllPages } from '~/utils/fetch-all-pages'

  const { activityTypeLabel } = useEnumLabel()
  const { errorText } = useServerMessage()
  const { showQuotaPaywall } = useQuotaPaywall()

  // Register Chart.js components
  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    BarController,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    {
      id: 'currentWeekMarker',
      afterDatasetsDraw(chart, _args, pluginOptions: any) {
        const markerIndex = pluginOptions?.index
        if (typeof markerIndex !== 'number') return

        const xScale = chart.scales.x
        const yScale = chart.scales.y
        if (!xScale || !yScale) return

        const x = xScale.getPixelForValue(markerIndex)
        if (!Number.isFinite(x)) return

        const ctx = chart.ctx
        ctx.save()
        ctx.strokeStyle = pluginOptions?.color || chartColors.purple
        ctx.lineWidth = pluginOptions?.width || 2
        ctx.beginPath()
        ctx.moveTo(x, yScale.top)
        ctx.lineTo(x, yScale.bottom)
        ctx.stroke()
        ctx.restore()
      }
    }
  )

  const { formatDate, formatUserDate, timezone } = useFormat()
  // Moves on at midnight and when the page is shown again.
  const { localDay } = useAthleteDay()
  const { t } = useTranslate('workout')
  const { formatLocalizedDate } = useLocalizedDate()
  const formatMonthDay = (date: Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  useHead(
    computed(() => ({
      title: t.value('index_title'),
      meta: [{ name: 'description', content: t.value('index_meta_description') }]
    }))
  )

  const toast = useToast()
  const colorMode = useColorMode()
  const theme = useTheme()
  const userStore = useUserStore()
  const loading = usePageLoading('workouts')
  const fetchPage = usePageFetch()
  const allWorkouts = usePageState<any[]>('workouts', () => [])
  const currentPage = ref(1)
  const itemsPerPage = 20

  const activeMetricSettings = ref<{
    key: string
    title: string
    unit?: string
    max?: number
    step?: number
    showOverlays?: boolean
    defaultType?: 'line' | 'bar'
  } | null>(null)

  const defaultChartSettings: any = {
    performance: { smooth: true, showPoints: false, showLabels: false, yScale: 'dynamic', yMin: 0 },
    trainingLoad: { type: 'bar', opacity: 0.65, showLabels: false, yScale: 'dynamic', yMin: 0 },
    weeklyVolume: {
      type: 'bar',
      opacity: 0.65,
      showPoints: true,
      showLabels: false,
      yScale: 'dynamic',
      yMin: 0
    },
    relativeEffort: {
      type: 'line',
      opacity: 0.8,
      smooth: true,
      showPoints: true,
      showLabels: false,
      yScale: 'dynamic',
      yMin: 0
    },
    distribution: { showLabels: false }
  }

  const showStatistics = ref(false)

  const chartSettings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.workoutCharts || {}
    const merged: any = {}
    for (const key in defaultChartSettings) {
      merged[key] = {
        ...defaultChartSettings[key],
        ...(userSettings[key] || {})
      }
    }
    return merged
  })

  function openChartSettings(key: string, title: string, options: any = {}) {
    activeMetricSettings.value = { key, title, ...options }
  }

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()

  // Listeners
  const { isRunning: analyzingWorkouts, start: startAnalyses } = useAnalysisBatch(
    'analyze-workout',
    {
      refresh: () => Promise.all([fetchWorkouts(), refreshWorkoutTrends()]),
      announce({ completed, failure, skipped }) {
        if (skipped) {
          toast.add({
            title: t.value('analyze_all_nothing_new'),
            color: 'info',
            icon: 'i-ph-info-bold'
          })
        }
        if (completed) {
          toast.add({
            title: t.value('index_analysis_complete'),
            description: t.value('index_analysis_updated'),
            color: 'success',
            icon: 'i-ph-check-circle-bold'
          })
        }
        if (failure) {
          toast.add({
            title: t.value('analyzing_failed_title'),
            description: failure.error?.message || t.value('index_analysis_failed_desc'),
            color: 'error',
            icon: 'i-ph-warning-circle-bold'
          })
        }
      }
    }
  )

  useScoreExplanationResults({
    async refresh() {
      generatingExplanations.value = false
      await refreshWorkoutTrends()
    },
    ready() {
      toast.add({
        title: t.value('index_insights_ready'),
        description: t.value('index_insights_generated'),
        color: 'success',
        icon: 'i-ph-sparkle-bold'
      })
    },
    failed(run) {
      toast.add({
        title: t.value('index_insights_failed'),
        description: run.error?.message || t.value('index_insights_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  })

  // Filters
  const filterType = ref<string | undefined>(undefined)
  const filterAnalysis = ref<string | undefined>(undefined)
  const filterSource = ref<string | undefined>(undefined)
  const selectedWorkoutTags = ref<string[]>([])
  const ALL_TIME = 3650
  const selectedPeriod = ref<string | number>(30)

  // Filter options
  const workoutTypeOptions = useWorkoutTypeOptions()
  const recordedSports = computed(
    () => new Set(allWorkouts.value.map((w) => getCanonicalActivityType(w.type || '')))
  )
  const activityTypeOptions = computed(() => [
    { label: t.value('index_all_sports'), value: undefined },
    { label: t.value('index_sport_run'), value: 'Run' },
    { label: t.value('index_sport_ride'), value: 'Ride' },
    { label: t.value('index_sport_swim'), value: 'Swim' },
    // The other sports that this athlete has recorded
    ...workoutTypeOptions.value.filter(
      ({ value }) =>
        !['Ride', 'Run', 'Swim', 'Workout', 'Other'].includes(value) &&
        // The chosen one stays, also when no activity with the chosen tags has it
        (value === filterType.value || recordedSports.value.has(value))
    ),
    { label: t.value('index_other'), value: 'Other' }
  ])

  const analysisStatusOptions = computed(() => [
    { label: t.value('index_all_analysis'), value: undefined },
    { label: t.value('index_status_completed'), value: 'COMPLETED' },
    { label: t.value('index_status_pending'), value: 'PENDING' },
    { label: t.value('index_status_processing'), value: 'PROCESSING' },
    { label: t.value('index_status_not_started'), value: 'NOT_STARTED' },
    { label: t.value('index_status_quota'), value: 'QUOTA_EXCEEDED' }
  ])

  const sourceOptions = computed(() => [
    { label: t.value('index_all_sources'), value: undefined },
    { label: 'Intervals.icu', value: 'intervals' },
    { label: 'Strava', value: 'strava' },
    { label: 'Whoop', value: 'whoop' },
    { label: 'Garmin', value: 'garmin' }
  ])

  const [
    { data: workoutTagsData },
    { data: workoutTrendsData, pending: workoutTrendsLoading, refresh: refreshWorkoutTrends }
  ] = await Promise.all([
    usePageData<Array<{ value: string; count: number }>>('workouts-tags', () =>
      fetchPage('/api/workouts/tags')
    ),
    usePageData<any>(
      () => `workouts-trends:${selectedPeriod.value}:${joinTagQuery(selectedWorkoutTags.value)}`,
      () =>
        fetchPage('/api/scores/workout-trends', {
          query: {
            days: selectedPeriod.value === ALL_TIME ? 'all' : selectedPeriod.value,
            tags: joinTagQuery(selectedWorkoutTags.value)
          }
        })
    )
  ])

  // The scores cover the athlete's last days, so a new day brings other ones.
  watch(localDay, () => refreshWorkoutTrends())

  const tagOptions = computed(() =>
    (workoutTagsData.value || []).map((tag: any) => ({
      label: `${tag.value} (${tag.count})`,
      value: tag.value
    }))
  )

  // Fetch all workouts
  let latestFetch = 0
  /** A longer history would make the page itself slow to arrive, so the browser asks for it. */
  const MAX_WORKOUTS_IN_PAGE = 500

  let loadedTags: string | undefined

  async function fetchWorkouts() {
    const fetchId = ++latestFetch
    loading.value = true
    const tags = joinTagQuery(selectedWorkoutTags.value)
    if (import.meta.server) {
      const limit = MAX_WORKOUTS_IN_PAGE + 1
      const workouts = await fetchPage('/api/workouts', { query: { limit, tags, compact: true } })
      if (workouts.length === limit) return false
      allWorkouts.value = workouts
      return
    }
    try {
      // A 5,000-workout history fits in one compact response, with room to detect the end.
      const workouts = await fetchAllPages<any>(
        (offset, limit) =>
          $fetch<any, string & {}>('/api/workouts', {
            query: { limit, offset, tags, compact: true }
          }),
        6000
      )
      // A tag change while paging starts a newer fetch; drop this stale result
      if (fetchId !== latestFetch) return
      allWorkouts.value = workouts
      loadedTags = tags
    } catch (error) {
      if (fetchId !== latestFetch) return
      // Rows and totals of another tag choice would pass for those of this one
      if (tags !== loadedTags) allWorkouts.value = []
      console.error('Error fetching workouts:', error)
      toast.add({
        title: t.value('detail_error'),
        description: t.value('index_load_failed'),
        color: 'error'
      })
    } finally {
      if (fetchId === latestFetch) loading.value = false
    }
  }

  // Computed properties
  // The athlete's calendar day of a workout, as the list shows it
  const workoutDays = computed(() =>
    allWorkouts.value.map((workout) => formatUserDate(workout.date, timezone.value, 'yyyy-MM-dd'))
  )

  const summaryPeriodWindow = computed(() => {
    const today = localDay.value
    if (selectedPeriod.value !== ALL_TIME) return getPeriodWindow(today, selectedPeriod.value)

    // All time reaches back to the first activity, however old
    const first = workoutDays.value.reduce(
      (oldest, key) => (key < oldest ? key : oldest),
      dayKey(today)
    )
    const firstDay = new Date(`${first}T00:00:00Z`)
    const days = Math.round((today.getTime() - firstDay.getTime()) / 86_400_000) + 1
    return getPeriodWindow(today, days)
  })

  function workoutsBetween(start: Date, end: Date) {
    const from = dayKey(start)
    const to = dayKey(end)
    return allWorkouts.value.filter((_, i) => {
      const key = workoutDays.value[i]!
      return key >= from && key <= to
    })
  }

  const workoutsInCurrentPeriod = computed(() => {
    const { currentStart, currentEnd } = summaryPeriodWindow.value
    return workoutsBetween(currentStart, currentEnd)
  })

  const workoutsInPreviousPeriod = computed(() => {
    const { previousStart, previousEnd } = summaryPeriodWindow.value
    return workoutsBetween(previousStart, previousEnd)
  })

  function calcAvgScore(workouts: any[]): number | null {
    const withScores = workouts.filter(
      (w) => typeof w.overallScore === 'number' && w.overallScore > 0
    )
    if (withScores.length === 0) return null
    return withScores.reduce((sum, w) => sum + w.overallScore, 0) / withScores.length
  }

  function calcTotalHours(workouts: any[]): number {
    return workouts.reduce((sum, w) => sum + (w.durationSec || 0), 0) / 3600
  }

  const totalWorkouts = computed(() => workoutsInCurrentPeriod.value.length)
  const analyzedWorkouts = computed(
    () => workoutsInCurrentPeriod.value.filter((w) => w.aiAnalysisStatus === 'COMPLETED').length
  )
  const avgScore = computed(() => calcAvgScore(workoutsInCurrentPeriod.value))
  const totalHours = computed(() => calcTotalHours(workoutsInCurrentPeriod.value))

  const summaryMetricConfigs = computed(() => ({
    totalWorkouts: {
      title: t.value('metrics_total_workouts'),
      description: t.value('index_total_workouts_desc'),
      trendType: 'higher-is-better' as const,
      unit: ''
    },
    analyzedWorkouts: {
      title: t.value('metrics_ai_analyzed'),
      description: t.value('index_ai_analyzed_desc'),
      trendType: 'higher-is-better' as const,
      unit: ''
    },
    avgScore: {
      title: t.value('index_average_score'),
      description: t.value('index_average_score_desc'),
      trendType: 'higher-is-better' as const,
      unit: 'pts'
    },
    totalHours: {
      title: t.value('metrics_total_volume'),
      description: t.value('index_total_volume_desc'),
      trendType: 'higher-is-better' as const,
      unit: 'h'
    }
  }))

  const previousTotalWorkouts = computed(() => workoutsInPreviousPeriod.value.length)
  const previousAnalyzedWorkouts = computed(
    () => workoutsInPreviousPeriod.value.filter((w) => w.aiAnalysisStatus === 'COMPLETED').length
  )
  const previousAvgScore = computed(() => calcAvgScore(workoutsInPreviousPeriod.value))
  const previousTotalHours = computed(() => calcTotalHours(workoutsInPreviousPeriod.value))

  function percentDelta(current: number, previous: number): number | null {
    if (!Number.isFinite(previous) || previous <= 0) return null
    return ((current - previous) / previous) * 100
  }

  function formatNumericDelta(current: number, previous: number, unit = ''): string {
    const delta = current - previous
    const sign = delta > 0 ? '+' : ''
    if (unit) return `${sign}${formatNumber(delta, 1)} ${unit}`
    return `${sign}${formatNumber(delta)}`
  }

  function formatPercentDeltaLabel(current: number, previous: number): string {
    const delta = percentDelta(current, previous)
    if (delta === null) return t.value('index_no_prior_baseline')
    const sign = delta > 0 ? '+' : ''
    if (Math.abs(delta) < 0.1) return t.value('index_zero_vs_previous')
    return t.value('index_percent_vs_previous', { percent: `${sign}${formatNumber(delta)}` })
  }

  function formatSummaryValue(
    metric: 'totalWorkouts' | 'analyzedWorkouts' | 'avgScore' | 'totalHours',
    value: number | null
  ): string {
    if (value === null || Number.isNaN(value)) return t.value('index_na')
    if (metric === 'avgScore') return formatNumber(value, 1)
    if (metric === 'totalHours') return `${formatVolumeHours(value)} h`
    return formatNumber(value)
  }

  function openSummaryMetricModal(
    metric: 'totalWorkouts' | 'analyzedWorkouts' | 'avgScore' | 'totalHours'
  ) {
    selectedSummaryMetric.value = metric
    showSummaryMetricModal.value = true
  }

  const summaryWindowLabel = computed(() => {
    const { currentStart, currentEnd, previousStart, previousEnd } = summaryPeriodWindow.value
    const currentLabel = `${formatMonthDay(currentStart)} - ${formatMonthDay(currentEnd)}`
    const previousLabel = `${formatMonthDay(previousStart)} - ${formatMonthDay(previousEnd)}`
    return t.value('index_window', { current: currentLabel, previous: previousLabel })
  })

  const summaryComparisons = computed(() => {
    const avgCurrent = avgScore.value
    const avgPrevious = previousAvgScore.value

    return {
      totalWorkouts: {
        current: totalWorkouts.value,
        previous: previousTotalWorkouts.value,
        currentLabel: formatSummaryValue('totalWorkouts', totalWorkouts.value),
        previousLabel: formatSummaryValue('totalWorkouts', previousTotalWorkouts.value),
        percentDeltaLabel: formatPercentDeltaLabel(
          totalWorkouts.value,
          previousTotalWorkouts.value
        ),
        absoluteDeltaLabel: t.value('index_delta_workouts', {
          delta: formatNumericDelta(totalWorkouts.value, previousTotalWorkouts.value)
        })
      },
      analyzedWorkouts: {
        current: analyzedWorkouts.value,
        previous: previousAnalyzedWorkouts.value,
        currentLabel: formatSummaryValue('analyzedWorkouts', analyzedWorkouts.value),
        previousLabel: formatSummaryValue('analyzedWorkouts', previousAnalyzedWorkouts.value),
        percentDeltaLabel: formatPercentDeltaLabel(
          analyzedWorkouts.value,
          previousAnalyzedWorkouts.value
        ),
        absoluteDeltaLabel: t.value('index_delta_analyzed', {
          delta: formatNumericDelta(analyzedWorkouts.value, previousAnalyzedWorkouts.value)
        })
      },
      avgScore: {
        current: avgCurrent,
        previous: avgPrevious,
        currentLabel: formatSummaryValue('avgScore', avgCurrent),
        previousLabel: formatSummaryValue('avgScore', avgPrevious),
        percentDeltaLabel:
          avgCurrent !== null && avgPrevious !== null
            ? formatPercentDeltaLabel(avgCurrent, avgPrevious)
            : t.value('index_no_prior_baseline'),
        absoluteDeltaLabel:
          avgCurrent !== null && avgPrevious !== null
            ? `${formatNumericDelta(avgCurrent, avgPrevious, 'pts')}`
            : t.value('index_no_prior_baseline')
      },
      totalHours: {
        current: totalHours.value,
        previous: previousTotalHours.value,
        currentLabel: formatSummaryValue('totalHours', totalHours.value),
        previousLabel: formatSummaryValue('totalHours', previousTotalHours.value),
        percentDeltaLabel: formatPercentDeltaLabel(totalHours.value, previousTotalHours.value),
        absoluteDeltaLabel: `${formatNumericDelta(totalHours.value, previousTotalHours.value, 'h')}`
      }
    }
  })

  const summaryTrends = computed(() => ({
    totalWorkouts: {
      previous: previousTotalWorkouts.value,
      type: summaryMetricConfigs.value.totalWorkouts.trendType
    },
    analyzedWorkouts: {
      previous: previousAnalyzedWorkouts.value,
      type: summaryMetricConfigs.value.analyzedWorkouts.trendType
    },
    avgScore: {
      previous: previousAvgScore.value ?? 0,
      type: summaryMetricConfigs.value.avgScore.trendType
    },
    totalHours: {
      previous: previousTotalHours.value,
      type: summaryMetricConfigs.value.totalHours.trendType
    }
  }))

  const selectedSummaryMetricConfig = computed(
    () => summaryMetricConfigs.value[selectedSummaryMetric.value]
  )
  const selectedSummaryMetricComparison = computed(
    () => summaryComparisons.value[selectedSummaryMetric.value]
  )

  const filteredWorkouts = computed(() => {
    let workouts = [...allWorkouts.value]

    if (filterType.value) {
      // Run, ride and swim include their variants, such as virtual rides; `Other` is all the rest
      workouts = workouts.filter((w) => {
        const family = sportFamily(w.type)
        const sport = family === 'Run' || family === 'Ride' || family === 'Swim' ? family : 'Other'
        return (
          sport === filterType.value || getCanonicalActivityType(w.type || '') === filterType.value
        )
      })
    }

    if (filterAnalysis.value) {
      if (filterAnalysis.value === 'NOT_STARTED') {
        workouts = workouts.filter(
          (w) => !w.aiAnalysisStatus || w.aiAnalysisStatus === 'NOT_STARTED'
        )
      } else {
        workouts = workouts.filter((w) => w.aiAnalysisStatus === filterAnalysis.value)
      }
    }

    if (filterSource.value) {
      workouts = workouts.filter((w) => w.source === filterSource.value)
    }

    return workouts
  })

  useClampedPage(currentPage, () => filteredWorkouts.value.length, itemsPerPage)

  const paginatedWorkouts = computed(() => {
    const start = (currentPage.value - 1) * itemsPerPage
    const end = start + itemsPerPage
    return filteredWorkouts.value.slice(start, end)
  })

  // Functions
  function navigateToWorkout(id: string) {
    navigateTo(`/workouts/${id}`)
  }

  async function analyzeAllWorkouts() {
    const isFiltered =
      filterType.value ||
      filterAnalysis.value ||
      filterSource.value ||
      selectedWorkoutTags.value.length > 0
    const body = isFiltered ? { workoutIds: filteredWorkouts.value.map(({ id }) => id) } : undefined
    try {
      const response = await startAnalyses(() =>
        $fetch<any, string & {}>('/api/workouts/analyze-all', { method: 'POST', body })
      )
      if (!response.triggered) {
        const { key, color, icon } = analyzeAllIdleToast(response)
        toast.add({ title: t.value(key), color, icon })
        return
      }

      toast.add({
        title: t.value('analyzing_started_title'),
        description: response.message,
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('analyzing_failed_title'),
        description: errorText(error) || t.value('index_start_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // Score trends and insights functionality
  const generatingExplanations = ref(false)

  // Modal state
  const showModal = ref(false)
  const showSummaryMetricModal = ref(false)
  const selectedSummaryMetric = ref<
    'totalWorkouts' | 'analyzedWorkouts' | 'avgScore' | 'totalHours'
  >('totalWorkouts')
  const modalData = ref<{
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
  const showRelativeEffortExplain = ref(false)
  const relativeEffortExplainTarget = ref<'week' | 'range'>('week')
  const relativeEffortBandPreset = ref<'P20_P80' | 'P25_P75' | 'P30_P70' | 'AVG_20'>('P25_P75')

  // Generate all score explanations (batch job)
  async function generateExplanations() {
    generatingExplanations.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/scores/generate-explanations', {
        method: 'POST'
      })
      refreshRuns()

      toast.add({
        title: t.value('index_generating'),
        description: response.message || t.value('index_generating_desc'),
        color: 'success',
        icon: 'i-ph-sparkle-bold'
      })
    } catch (error: any) {
      generatingExplanations.value = false
      if ((error?.statusCode ?? error?.status) === 429) {
        await showQuotaPaywall({ operation: 'score_explanations', reason: 'quota_exceeded' })
        return
      }
      toast.add({
        title: t.value('index_generation_failed'),
        description: errorText(error) || t.value('index_generate_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // The English title picks the metric; the modal shows its translation.
  const modalTitles: Record<string, string> = {
    'Overall Workout Performance': 'index_overall_performance',
    'Technical Execution': 'index_technical_execution',
    'Effort Management': 'index_effort_management',
    'Workout Execution': 'index_workout_execution'
  }

  // The modal is shared: only the score opened last may fill it
  let latestModalRequest = 0

  // Open workout modal with AI insights
  async function openWorkoutModal(title: string, score: number | null, color?: string) {
    if (!score) return

    const metricName = getWorkoutMetricName(title)

    modalData.value = {
      title: modalTitles[title] ? t.value(modalTitles[title]) : title,
      score,
      explanation: t.value('index_loading_insights'),
      analysisData: undefined,
      color: color as any
    }
    showModal.value = true
    const request = ++latestModalRequest

    if (selectedWorkoutTags.value.length > 0) {
      modalData.value.explanation = t.value('index_tags_unavailable')
      return
    }
    if (!hasExplanationPeriod(selectedPeriod.value)) {
      modalData.value.explanation = t.value('index_period_unavailable')
      return
    }

    try {
      const response: any = await $fetch<any, string & {}>('/api/scores/explanation', {
        query: {
          type: 'workout',
          period: selectedPeriod.value.toString(),
          metric: metricName,
          score
        }
      })

      if (request !== latestModalRequest) return

      if (response.cached === false && response.generating) {
        // Wait 3 seconds and retry
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const retryResponse: any = await $fetch<any, string & {}>('/api/scores/explanation', {
          query: {
            type: 'workout',
            period: selectedPeriod.value.toString(),
            metric: metricName,
            score
          }
        })
        if (request !== latestModalRequest) return
        modalData.value.analysisData = retryResponse.analysis
        modalData.value.explanation = null
      } else if (response.cached === false && !response.generating) {
        // Not cached and not generating (manual trigger required)
        modalData.value.explanation = t.value('index_no_insights')
      } else {
        modalData.value.analysisData = response.analysis
        modalData.value.explanation = null
      }
    } catch (error) {
      if (request !== latestModalRequest) return
      console.error('Error fetching workout explanation:', error)
      modalData.value.explanation = t.value('index_explanation_failed')
    }
  }

  // Map display names to metric names
  function getWorkoutMetricName(title: string): string {
    const mapping: Record<string, string> = {
      Overall: 'overall',
      'Technical Execution': 'technical',
      'Effort Management': 'effort',
      'Pacing Strategy': 'pacing',
      'Workout Execution': 'execution'
    }
    return mapping[title] || title.toLowerCase()
  }

  // Chart data computations
  const activityDistributionData = computed(() => {
    const typeCounts: Record<string, number> = {}
    allWorkouts.value.forEach((w) => {
      const type = w.type
        ? activityTypeLabel(getCanonicalActivityType(w.type))
        : t.value('index_other')
      typeCounts[type] = (typeCounts[type] || 0) + 1
    })

    const labels = Object.keys(typeCounts)
    const data = Object.values(typeCounts)

    return {
      labels,
      datasets: [
        {
          data,
          backgroundColor: [
            chartAlpha('blue', 0.8), // blue for Run
            chartAlpha('green', 0.8), // green for Ride
            chartAlpha('amber', 0.8), // yellow for Swim
            chartAlpha('purple', 0.8), // purple for Other
            chartAlpha('red', 0.8), // red
            chartAlpha('cyan', 0.8) // cyan
          ],
          borderColor: [
            chartColors.blue,
            chartColors.green,
            chartColors.amber,
            chartColors.purple,
            chartColors.red,
            chartColors.cyan
          ],
          borderWidth: 2
        }
      ]
    }
  })

  function sum(values: number[]): number {
    return values.reduce((total, value) => total + value, 0)
  }

  function movingAverage(values: number[], windowSize: number): number[] {
    return values.map((_, index) => {
      const start = Math.max(0, index - windowSize + 1)
      const slice = values.slice(start, index + 1)
      return sum(slice) / slice.length
    })
  }

  function workloadScore(workout: any): number {
    return getStressScore(workout)
  }

  function percentile(values: number[], p: number): number {
    if (values.length === 0) return 0
    const sorted = [...values].sort((a, b) => a - b)
    const pos = (sorted.length - 1) * p
    const base = Math.floor(pos)
    const rest = pos - base
    const current = sorted[base] || 0
    const next = sorted[base + 1] ?? current
    return current + rest * (next - current)
  }

  function formatHoursMinutes(hours: number): string {
    const totalMinutes = Math.round(hours * 60)
    const h = Math.floor(totalMinutes / 60)
    const m = totalMinutes % 60
    return m > 0 ? `${h}h ${m}m` : `${h}h`
  }

  function formatDeltaLabel(current: number, previous: number, unit = ''): string {
    if (!Number.isFinite(previous) || previous <= 0) return t.value('index_no_baseline')
    const delta = ((current - previous) / previous) * 100
    const sign = delta >= 0 ? '+' : ''
    return `${sign}${formatNumber(delta)}%${unit}`
  }

  const relativeEffortBandOptions = computed(() => [
    { label: 'P20-P80', value: 'P20_P80' },
    { label: 'P25-P75', value: 'P25_P75' },
    { label: 'P30-P70', value: 'P30_P70' },
    { label: t.value('index_avg_band'), value: 'AVG_20' }
  ])

  function openRelativeEffortExplain(target: 'week' | 'range') {
    relativeEffortExplainTarget.value = target
    showRelativeEffortExplain.value = true
  }

  const dailyLoadSeries = computed(() => {
    // The 6 days before the chart, so that its first average covers 7 days too
    const lead = 6
    const startDate = addDays(localDay.value, -29 - lead)

    const labels: string[] = []
    const keys: string[] = []
    const values: number[] = []
    const indexByKey = new Map<string, number>()

    for (let i = 0; i < 30 + lead; i++) {
      const date = addDays(startDate, i)
      labels.push(formatMonthDay(date))
      const key = dayKey(date)
      keys.push(key)
      values.push(0)
      indexByKey.set(key, i)
    }

    allWorkouts.value.forEach((workout, i) => {
      const key = workoutDays.value[i]!
      const index = indexByKey.get(key)
      if (index === undefined || values[index] === undefined) return
      values[index] += workloadScore(workout)
    })

    return {
      labels: labels.slice(lead),
      keys: keys.slice(lead),
      values: values.slice(lead),
      average: movingAverage(values, 7).slice(lead)
    }
  })

  // Weeks before the chart, so that its first 4 week average covers 4 weeks too
  const WEEKLY_LEAD = 3

  const weeklyHistory = computed(() => {
    const startWeek = addDays(weekStartMonday(localDay.value), -7 * (7 + WEEKLY_LEAD))

    const buckets = Array.from({ length: 8 + WEEKLY_LEAD }, (_, index) => {
      const start = addDays(startWeek, index * 7)
      return {
        start,
        key: dayKey(start),
        label: formatMonthDay(start),
        score: 0,
        volumeHours: 0
      }
    })

    const indexByWeek = new Map(buckets.map((bucket, index) => [bucket.key, index]))

    allWorkouts.value.forEach((workout, i) => {
      const day = new Date(`${workoutDays.value[i]}T00:00:00Z`)
      const index = indexByWeek.get(dayKey(weekStartMonday(day)))
      if (index === undefined || !buckets[index]) return

      buckets[index]!.score += workloadScore(workout)
      buckets[index]!.volumeHours += (workout.durationSec || 0) / 3600
    })

    return buckets
  })

  const weeklySeries = computed(() => weeklyHistory.value.slice(WEEKLY_LEAD))

  function loadAndVolumeDatasets(
    metric: 'trainingLoad' | 'weeklyVolume',
    values: number[],
    average: number[]
  ) {
    const settings = chartSettings.value[metric]
    const daily = metric === 'trainingLoad'
    const color = daily ? 'green' : 'indigo'
    const line = settings.type === 'line'
    const target = settings.showTarget ? settings.targetValue : undefined
    return [
      {
        type: settings.type,
        label: daily ? t.value('index_daily_load') : t.value('index_weekly_hours'),
        data: values,
        backgroundColor: chartAlpha(color, settings.opacity),
        borderColor: chartAlpha(color, 1),
        borderWidth: 1.5,
        borderRadius: 4,
        fill: line,
        pointRadius: settings.showPoints ? 3 : 0,
        tension: settings.smooth === false ? 0 : 0.3
      },
      {
        type: 'line',
        label: daily ? t.value('index_7d_average') : t.value('index_4w_average'),
        data: average,
        borderColor: chartAlpha(color, 1),
        backgroundColor: chartAlpha(color, 0.2),
        borderWidth: 2,
        borderDash: line ? [6, 4] : [],
        pointRadius: !line && settings.showPoints ? 3 : 0,
        pointBackgroundColor: theme.colors.value.chartTooltip.backgroundColor,
        pointHoverRadius: 4,
        tension: settings.smooth === false ? 0 : 0.3
      },
      ...(typeof target === 'number' && Number.isFinite(target)
        ? [
            {
              type: 'line',
              label: t.value('chart_col_target'),
              data: values.map(() => target),
              borderColor: theme.colors.value.chartMuted,
              borderDash: [3, 3],
              borderWidth: 1.5,
              pointRadius: 0,
              fill: false
            }
          ]
        : [])
    ]
  }

  const trainingLoadData = computed(() => {
    const { labels, values, average } = dailyLoadSeries.value
    return { labels, datasets: loadAndVolumeDatasets('trainingLoad', values, average) }
  })

  const weeklyVolumeData = computed(() => {
    const labels = weeklySeries.value.map((week) => week.label)
    const hours = weeklySeries.value.map((week) => week.volumeHours)
    const avg = movingAverage(
      weeklyHistory.value.map((week) => week.volumeHours),
      4
    ).slice(WEEKLY_LEAD)

    return { labels, datasets: loadAndVolumeDatasets('weeklyVolume', hours, avg) }
  })

  const relativeEffortBandLabel = computed(() => {
    return (
      relativeEffortBandOptions.value.find(
        (option) => option.value === relativeEffortBandPreset.value
      )?.label || 'P25-P75'
    )
  })

  const relativeEffortBaselineScores = computed(() =>
    weeklySeries.value.slice(0, -1).map((week) => week.score)
  )

  const relativeEffortRange = computed(() => {
    const baseline = relativeEffortBaselineScores.value
    if (baseline.length === 0) return { low: 0, high: 0 }

    const avg = sum(baseline) / baseline.length
    if (relativeEffortBandPreset.value === 'AVG_20' || baseline.length < 4) {
      return { low: avg * 0.8, high: avg * 1.2 }
    }

    const preset: Record<'P20_P80' | 'P25_P75' | 'P30_P70', { low: number; high: number }> = {
      P20_P80: { low: 0.2, high: 0.8 },
      P25_P75: { low: 0.25, high: 0.75 },
      P30_P70: { low: 0.3, high: 0.7 }
    }

    const selected = preset[relativeEffortBandPreset.value as 'P20_P80' | 'P25_P75' | 'P30_P70']
    return {
      low: percentile(baseline, selected.low),
      high: percentile(baseline, selected.high)
    }
  })

  const relativeEffortCurrentScore = computed(() =>
    Math.round(weeklySeries.value[weeklySeries.value.length - 1]?.score || 0)
  )

  const relativeEffortRangeLabel = computed(() => {
    const low = Math.round(relativeEffortRange.value.low)
    const high = Math.round(relativeEffortRange.value.high)
    return `${low}-${high}`
  })

  const relativeEffortStatus = computed<'below' | 'within' | 'above'>(() => {
    const score = relativeEffortCurrentScore.value
    if (score < relativeEffortRange.value.low) return 'below'
    if (score > relativeEffortRange.value.high) return 'above'
    return 'within'
  })

  // With no recent load there is no expected range, so "within range" would be praise for nothing.
  const hasRelativeEffortRange = computed(() => Math.round(relativeEffortRange.value.high) > 0)

  const relativeEffortStatusTitle = computed(() => {
    if (!hasRelativeEffortRange.value) return t.value('index_not_enough_data')
    if (relativeEffortStatus.value === 'below') return t.value('index_below_range')
    if (relativeEffortStatus.value === 'above') return t.value('index_above_range')
    return t.value('index_within_range')
  })

  const relativeEffortStatusMessage = computed(() => {
    if (!hasRelativeEffortRange.value) {
      return t.value('index_range_pending')
    }
    if (relativeEffortStatus.value === 'below') {
      return t.value('index_below_message')
    }
    if (relativeEffortStatus.value === 'above') {
      return t.value('index_above_message')
    }
    return t.value('index_within_message')
  })

  const relativeEffortStatusClass = computed(() => {
    if (!hasRelativeEffortRange.value) return 'text-muted'
    if (relativeEffortStatus.value === 'below') return 'text-warning'
    if (relativeEffortStatus.value === 'above') return 'text-error'
    return 'text-success'
  })

  const relativeEffortExplainTitle = computed(() =>
    relativeEffortExplainTarget.value === 'week'
      ? t.value('index_this_week_score')
      : t.value('index_expected_range')
  )

  const relativeEffortExplainSummary = computed(() => {
    if (relativeEffortExplainTarget.value === 'week') {
      return t.value('index_week_score_summary', { score: relativeEffortCurrentScore.value })
    }
    return t.value('index_range_summary', {
      range: relativeEffortRangeLabel.value,
      band: relativeEffortBandLabel.value
    })
  })

  const relativeEffortExplainComputation = computed(() => {
    if (relativeEffortExplainTarget.value === 'week') {
      return t.value('index_week_score_computation')
    }
    if (
      relativeEffortBandPreset.value === 'AVG_20' ||
      relativeEffortBaselineScores.value.length < 4
    ) {
      return t.value('index_avg_computation')
    }
    return t.value('index_percentile_computation', { band: relativeEffortBandLabel.value })
  })

  const relativeEffortExplainWindow = computed(() => {
    const baselineCount = relativeEffortBaselineScores.value.length
    return t.value('index_baseline_window', { count: baselineCount })
  })

  const relativeEffortData = computed(() => {
    const labels = weeklySeries.value.map((week) => week.label)
    const scores = weeklySeries.value.map((week) => week.score)
    const low = labels.map(() => relativeEffortRange.value.low)
    const high = labels.map(() => relativeEffortRange.value.high)
    const currentIndex = labels.length - 1
    const settings = chartSettings.value.relativeEffort
    const isBar = settings.type === 'bar'
    const target = settings.showTarget ? settings.targetValue : undefined

    return {
      labels,
      datasets: [
        {
          type: 'line',
          label: t.value('index_range_low'),
          data: low,
          borderWidth: 0,
          pointRadius: 0,
          fill: false
        },
        {
          type: 'line',
          label: t.value('index_expected_range'),
          data: high,
          borderWidth: 0,
          pointRadius: 0,
          fill: '-1',
          backgroundColor: chartAlpha('gray', 0.18)
        },
        {
          type: isBar ? 'bar' : 'line',
          label: t.value('index_weekly_score'),
          data: scores,
          borderColor: chartAlpha('gray', settings.opacity),
          backgroundColor: (context: any) =>
            chartAlpha(context.dataIndex === currentIndex ? 'purple' : 'gray', settings.opacity),
          borderWidth: 1.5,
          pointRadius: (context: any) => {
            if (!settings.showPoints) return 0
            return context.dataIndex === currentIndex ? 7 : 5
          },
          pointBorderWidth: 2,
          pointBorderColor: (context: any) =>
            context.dataIndex === currentIndex ? chartAlpha('purple', 1) : chartColors.gray,
          pointBackgroundColor: (context: any) =>
            context.dataIndex === currentIndex
              ? chartAlpha('purple', 0.65)
              : theme.colors.value.chartTooltip.backgroundColor,
          tension: settings.smooth ? 0.2 : 0
        },
        ...(typeof target === 'number'
          ? [
              {
                type: 'line',
                data: labels.map(() => target),
                borderColor: theme.colors.value.chartMuted,
                borderDash: [6, 4],
                borderWidth: 1.5,
                pointRadius: 0,
                fill: false
              }
            ]
          : [])
      ]
    }
  })

  const trainingLoadStats = computed(() => {
    const values = dailyLoadSeries.value.values
    const { previousStart, previousEnd } = getPeriodWindow(localDay.value, values.length)
    const current = Math.round(sum(values))
    const previous = Math.round(sum(workoutsBetween(previousStart, previousEnd).map(workloadScore)))
    return {
      current,
      deltaLabel: formatDeltaLabel(current, previous)
    }
  })

  const weeklyVolumeStats = computed(() => {
    const hours = weeklySeries.value.map((week) => week.volumeHours)
    const current = hours[hours.length - 1] || 0
    const previous = hours[hours.length - 2] || 0
    return {
      currentLabel: formatHoursMinutes(current),
      deltaLabel: formatDeltaLabel(current, previous)
    }
  })

  // Chart options
  const doughnutChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'bottom' as const,
        labels: {
          padding: 15,
          font: {
            size: 12,
            weight: 'bold' as const
          },
          usePointStyle: true,
          pointStyle: 'circle'
        }
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 12 }
      }
    }
  }))

  const baseComboChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: {
          font: {
            size: 12,
            weight: 'bold' as const
          },
          usePointStyle: true,
          pointStyle: 'circle',
          boxWidth: 6
        }
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 12 }
      }
    },
    scales: {
      x: {
        grid: {
          display: false
        },
        ticks: {
          font: {
            size: 12,
            weight: 'bold' as const
          },
          maxRotation: 0,
          minRotation: 0
        },
        border: {
          display: false
        }
      },
      y: {
        beginAtZero: true,
        position: 'right' as const,
        ticks: {
          font: {
            size: 12,
            weight: 'bold' as const
          },
          maxTicksLimit: 5
        },
        grid: {
          drawTicks: false
        },
        border: {
          display: false
        }
      }
    }
  }))

  const trainingLoadChartOptions = computed(() => {
    const opts = JSON.parse(JSON.stringify(baseComboChartOptions.value))
    const settings = chartSettings.value.trainingLoad

    opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
    opts.scales.y.beginAtZero = settings.yScale !== 'fixed'

    opts.plugins.datalabels = {
      display: (context: any) => {
        return settings.showLabels && context.datasetIndex === 0
      },
      color: theme.colors.value.chartText,
      align: 'top' as const,
      anchor: 'end' as const,
      offset: 4,
      font: { size: 12, weight: 'bold' as const },
      formatter: (value: any) => formatNumber(value)
    }

    opts.plugins.tooltip = {
      ...opts.plugins.tooltip,
      callbacks: {
        label: (context: any) => {
          if (context.dataset.label === t.value('chart_col_target')) {
            return t.value('result_target', { value: formatNumber(context.parsed.y) })
          }
          if (context.dataset.label === t.value('index_7d_average')) {
            return t.value('index_7d_avg_tooltip', { value: formatNumber(context.parsed.y) })
          }
          return t.value('index_load_tooltip', { value: formatNumber(context.parsed.y) })
        }
      }
    }

    return opts
  })

  const weeklyVolumeChartOptions = computed(() => {
    const opts = JSON.parse(JSON.stringify(baseComboChartOptions.value))
    const settings = chartSettings.value.weeklyVolume

    opts.scales.y.min = settings.yScale === 'fixed' ? settings.yMin || 0 : undefined
    opts.scales.y.beginAtZero = settings.yScale !== 'fixed'

    opts.plugins.datalabels = {
      display: (context: any) => {
        return settings.showLabels && context.datasetIndex === 0
      },
      color: theme.colors.value.chartText,
      align: 'top' as const,
      anchor: 'end' as const,
      offset: 4,
      font: { size: 12, weight: 'bold' as const },
      formatter: (value: any) => formatNumber(value, 1)
    }

    opts.plugins.tooltip = {
      ...opts.plugins.tooltip,
      callbacks: {
        label: (context: any) => {
          if (context.dataset.label === t.value('chart_col_target')) {
            return t.value('result_target', { value: formatHoursMinutes(context.parsed.y) })
          }
          const label =
            context.dataset.label === t.value('index_4w_average')
              ? t.value('index_4w_avg')
              : t.value('index_volume')
          return `${label}: ${formatHoursMinutes(context.parsed.y)}`
        }
      }
    }

    return opts
  })

  const relativeEffortChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false
      },
      datalabels: {
        display: (context: any) => context.dataset.label === t.value('index_weekly_score'),
        color: theme.colors.value.chartText,
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 4,
        font: { size: 12, weight: 'bold' as const },
        formatter: (value: any) => formatNumber(value)
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        borderWidth: 1,
        callbacks: {
          label: (context: any) => {
            if (context.dataset.label !== t.value('index_weekly_score')) return null
            return t.value('index_score_tooltip', { value: formatNumber(context.parsed.y) })
          },
          afterLabel: (context: any) => {
            if (context.dataset.label !== t.value('index_weekly_score')) return null
            return t.value('index_range_tooltip', { range: relativeEffortRangeLabel.value })
          }
        }
      },
      currentWeekMarker: {
        index: weeklySeries.value.length - 1,
        color: chartAlpha('purple', 0.9),
        width: 2
      }
    },
    scales: {
      x: {
        // Bars at the two ends would be cut in half without their own space
        offset: chartSettings.value.relativeEffort.type === 'bar',
        ticks: {
          font: {
            size: 12,
            weight: 'bold' as const
          }
        },
        border: {
          display: false
        }
      },
      y: {
        min:
          chartSettings.value.relativeEffort.yScale === 'fixed'
            ? chartSettings.value.relativeEffort.yMin || 0
            : undefined,
        beginAtZero: chartSettings.value.relativeEffort.yScale !== 'fixed',
        position: 'right' as const,
        ticks: {
          font: {
            size: 12,
            weight: 'bold' as const
          },
          maxTicksLimit: 5
        },
        grid: {
          drawTicks: false
        },
        border: {
          display: false
        }
      }
    }
  }))

  const periodOptions = computed(() => [
    { label: t.value('index_7_days'), value: 7 },
    { label: t.value('index_14_days'), value: 14 },
    { label: t.value('index_30_days'), value: 30 },
    { label: t.value('index_90_days'), value: 90 },
    { label: t.value('index_year_to_date'), value: 'YTD' },
    { label: t.value('index_all_time'), value: ALL_TIME }
  ])

  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const showLogActivityModal = ref(false)
  async function refreshAfterLogging() {
    await Promise.all([fetchWorkouts(), refreshWorkoutTrends()])
  }

  const workoutsOverflowItems = computed(() => [
    [
      {
        label: t.value('log_title'),
        icon: 'i-ph-plus-bold',
        onSelect: () => {
          showLogActivityModal.value = true
        }
      },
      {
        label: t.value('index_tasks'),
        icon: 'i-ph-queue-bold',
        onSelect: () => toggleTriggerMonitor()
      },
      {
        label: t.value('index_analyze_last_10'),
        icon: 'i-ph-sparkle-bold',
        disabled: loading.value || analyzingWorkouts.value,
        onSelect: () => {
          void analyzeAllWorkouts()
        }
      },
      ...periodOptions.value.map((option) => ({
        label: option.label,
        icon: 'i-ph-calendar-dots-bold',
        onSelect: () => {
          selectedPeriod.value = option.value
        }
      }))
    ]
  ])

  // Watch filters and reset to page 1
  watch([filterType, filterAnalysis, filterSource, selectedWorkoutTags], () => {
    currentPage.value = 1
  })

  // The trend request follows the tags by itself.
  watch(selectedWorkoutTags, async () => {
    await fetchWorkouts()
  })

  await usePageLoad('workouts', fetchWorkouts)
</script>
