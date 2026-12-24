<template>
  <UDashboardPanel id="workouts">
    <template #header>
      <UDashboardNavbar :title="t('index_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="workoutsOverflowItems">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>

            <USelect
              v-model="selectedPeriod"
              :items="periodOptions"
              size="sm"
              class="hidden w-32 md:block"
              color="neutral"
              variant="outline"
            />

            <UButton
              :aria-label="t('index_analyze_last_10')"
              :loading="analyzingWorkouts"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-heroicons-cpu-chip"
              class="font-bold"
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
              icon="i-heroicons-sparkles"
              size="sm"
              class="font-bold"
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
                icon="i-heroicons-sparkles"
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
      <div class="relative p-0 sm:p-6 space-y-4 sm:space-y-6">
        <div
          v-if="isGarminConnected"
          class="px-4 pt-1 sm:px-0 sm:pt-0 sm:absolute sm:right-6 sm:top-6 sm:z-10"
        >
          <div class="flex items-center gap-1.5">
            <span
              class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-widest"
            >
              {{ t('index_garmin_notice') }}
            </span>
            <img
              src="/images/logos/Garmin-Tag-black-high-res.png"
              class="h-5 w-auto dark:hidden"
              alt="Garmin"
            />
            <img
              src="/images/logos/Garmin-Tag-white-high-res.png"
              class="hidden h-5 w-auto dark:block"
              alt="Garmin"
            />
          </div>
        </div>

        <!-- Dashboard Branding -->
        <div class="px-4 sm:px-0">
          <h1 class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight">
            {{ t('index_title') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
          >
            {{ t('index_subtitle') }}
          </p>
        </div>

        <!-- Main 2:1 Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
          <!-- MAIN COLUMN (Left 2/3) -->
          <div class="lg:col-span-2 space-y-4 sm:space-y-6">
            <!-- Summary Stats (Mini) -->
            <WorkoutSummary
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
          <div class="space-y-4 sm:space-y-6">
            <!-- Biometric Integrity Radar -->
            <UCard
              :ui="{
                root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
                body: 'p-4 sm:p-6'
              }"
            >
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon name="i-heroicons-swatch" class="size-4 text-blue-500" />
                  <h3
                    class="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider"
                  >
                    {{ t('index_execution_balance') }}
                  </h3>
                </div>
              </template>
              <div v-if="workoutTrendsLoading" class="h-[320px] flex items-center justify-center">
                <UIcon name="i-heroicons-arrow-path" class="size-6 animate-spin text-gray-400" />
              </div>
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
                <UIcon name="i-heroicons-presentation-chart-line" class="size-4 text-amber-500" />
                <h3 class="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">
                  {{ t('index_scoreboard') }}
                </h3>
              </div>
              <ScoreCard
                :title="t('index_overall_quality')"
                :score="workoutTrendsData?.summary?.avgOverall ?? null"
                icon="i-heroicons-star"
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
                icon="i-heroicons-cog"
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
                icon="i-heroicons-fire"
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
                icon="i-heroicons-check-circle"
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

          <!-- Workout History Table Area (Moved to last for mobile, full width on desktop) -->
          <div class="lg:col-span-3 space-y-4">
            <UCard
              :ui="{
                root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
                body: 'p-3'
              }"
              class="bg-gray-50/50 dark:bg-gray-900/40 border-dashed border-gray-200 dark:border-gray-800"
            >
              <div class="grid grid-cols-1 md:grid-cols-4 gap-2">
                <USelect
                  v-model="filterType"
                  :items="activityTypeOptions"
                  :placeholder="t('index_filter_sport')"
                  size="sm"
                  color="neutral"
                  variant="outline"
                />
                <USelect
                  v-model="filterAnalysis"
                  :items="analysisStatusOptions"
                  :placeholder="t('index_filter_status')"
                  size="sm"
                  color="neutral"
                  variant="outline"
                />
                <USelect
                  v-model="filterSource"
                  :items="sourceOptions"
                  :placeholder="t('index_filter_source')"
                  size="sm"
                  color="neutral"
                  variant="outline"
                />
                <USelectMenu
                  v-if="tagOptions.length > 0"
                  v-model="selectedWorkoutTags"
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
            </UCard>

            <WorkoutTable
              v-model:current-page="currentPage"
              :workouts="paginatedWorkouts"
              :loading="loading"
              :total-workouts="filteredWorkouts.length"
              @navigate="navigateToWorkout"
            />
          </div>
        </div>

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
          :ui="{ content: 'sm:max-w-lg' }"
          :title="t('index_effort_explained')"
          :description="t('index_effort_explained_desc')"
        >
          <template #content>
            <div class="p-5 space-y-4">
              <div>
                <h3
                  class="text-sm font-black uppercase tracking-wide text-gray-900 dark:text-white"
                >
                  {{ relativeEffortExplainTitle }}
                </h3>
                <p class="text-sm text-gray-600 dark:text-gray-300 mt-2">
                  {{ relativeEffortExplainSummary }}
                </p>
              </div>

              <div class="space-y-2">
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_computation') }}
                  </p>
                  <p class="text-sm text-gray-800 dark:text-gray-100 mt-1">
                    {{ relativeEffortExplainComputation }}
                  </p>
                </div>
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_data_window') }}
                  </p>
                  <p class="text-sm text-gray-800 dark:text-gray-100 mt-1">
                    {{ relativeEffortExplainWindow }}
                  </p>
                </div>
              </div>

              <div class="flex justify-end">
                <UButton
                  color="neutral"
                  variant="soft"
                  @click="
                    () => {
                      showRelativeEffortExplain = false
                    }
                  "
                >
                  {{ t('index_close') }}
                </UButton>
              </div>
            </div>
          </template>
        </UModal>

        <UModal
          v-model:open="showSummaryMetricModal"
          :ui="{ content: 'sm:max-w-lg' }"
          :title="t('index_comparison_detail')"
          :description="t('index_comparison_detail_desc')"
        >
          <template #content>
            <div class="p-5 space-y-4">
              <div>
                <h3
                  class="text-sm font-black uppercase tracking-wide text-gray-900 dark:text-white"
                >
                  {{ selectedSummaryMetricConfig.title }}
                </h3>
                <p class="text-sm text-gray-600 dark:text-gray-300 mt-2">
                  {{ selectedSummaryMetricConfig.description }}
                </p>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_current_period') }}
                  </p>
                  <p class="text-lg font-black text-gray-900 dark:text-white mt-1">
                    {{ selectedSummaryMetricComparison.currentLabel }}
                  </p>
                </div>
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_previous_period') }}
                  </p>
                  <p class="text-lg font-black text-gray-900 dark:text-white mt-1">
                    {{ selectedSummaryMetricComparison.previousLabel }}
                  </p>
                </div>
              </div>

              <div class="space-y-2">
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_trend') }}
                  </p>
                  <p class="text-sm text-gray-800 dark:text-gray-100 mt-1">
                    {{ selectedSummaryMetricComparison.percentDeltaLabel }}
                  </p>
                </div>
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_absolute_delta') }}
                  </p>
                  <p class="text-sm text-gray-800 dark:text-gray-100 mt-1">
                    {{ selectedSummaryMetricComparison.absoluteDeltaLabel }}
                  </p>
                </div>
                <div class="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p class="text-[10px] uppercase tracking-wider text-gray-500">
                    {{ t('index_comparison_window') }}
                  </p>
                  <p class="text-sm text-gray-800 dark:text-gray-100 mt-1">
                    {{ summaryWindowLabel }}
                  </p>
                </div>
              </div>

              <div class="flex justify-end">
                <UButton
                  color="neutral"
                  variant="soft"
                  @click="
                    () => {
                      showSummaryMetricModal = false
                    }
                  "
                >
                  {{ t('index_close') }}
                </UButton>
              </div>
            </div>
          </template>
        </UModal>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { Bar, Doughnut, Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'
  import WorkoutSummary from '~/components/workouts/WorkoutSummary.vue'
  import WorkoutTable from '~/components/workouts/WorkoutTable.vue'
  import TrendChart from '~/components/TrendChart.vue'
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

  // Register Chart.js components
  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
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
        ctx.strokeStyle = pluginOptions?.color || '#a855f7'
        ctx.lineWidth = pluginOptions?.width || 2
        ctx.beginPath()
        ctx.moveTo(x, yScale.top)
        ctx.lineTo(x, yScale.bottom)
        ctx.stroke()
        ctx.restore()
      }
    }
  )

  const { formatDate, getUserLocalDate, timezone } = useFormat()
  const { t } = useTranslate('workout')
  const { formatLocalizedDate } = useLocalizedDate()
  const formatMonthDay = (date: Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: timezone.value })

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
  const integrationStore = useIntegrationStore()
  const loading = ref(true)
  const analyzingWorkouts = ref(false)
  const allWorkouts = ref<any[]>([])
  const currentPage = ref(1)
  const itemsPerPage = 20
  const isGarminConnected = computed(() => {
    return (
      integrationStore.integrationStatus?.integrations?.some((i: any) => i.provider === 'garmin') ??
      false
    )
  })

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
    trainingLoad: { type: 'bar', showLabels: false, yScale: 'dynamic', yMin: 0 },
    weeklyVolume: { type: 'bar', showLabels: false, yScale: 'dynamic', yMin: 0 },
    relativeEffort: {
      smooth: true,
      showPoints: true,
      showLabels: false,
      yScale: 'dynamic',
      yMin: 0
    },
    distribution: { showLabels: false }
  }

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
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  // Listeners
  onTaskCompleted('analyze-workout', async () => {
    await fetchWorkouts()
    analyzingWorkouts.value = false
    toast.add({
      title: t.value('index_analysis_complete'),
      description: t.value('index_analysis_updated'),
      color: 'success',
      icon: 'i-heroicons-check-circle'
    })
  })

  onTaskCompleted('generate-score-explanations', async () => {
    await refreshNuxtData('workout-trends')
    generatingExplanations.value = false
    toast.add({
      title: t.value('index_insights_ready'),
      description: t.value('index_insights_generated'),
      color: 'success',
      icon: 'i-heroicons-sparkles'
    })
  })

  onTaskFailed('analyze-workout', async (run) => {
    analyzingWorkouts.value = false
    toast.add({
      title: t.value('analyzing_failed_title'),
      description: run.error?.message || t.value('index_analysis_failed_desc'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  onTaskFailed('generate-score-explanations', async (run) => {
    generatingExplanations.value = false
    toast.add({
      title: t.value('index_insights_failed'),
      description: run.error?.message || t.value('index_insights_failed_desc'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  // Filters
  const filterType = ref<string | undefined>(undefined)
  const filterAnalysis = ref<string | undefined>(undefined)
  const filterSource = ref<string | undefined>(undefined)
  const selectedWorkoutTags = ref<string[]>([])

  // Filter options
  const activityTypeOptions = computed(() => [
    { label: t.value('index_all_sports'), value: undefined },
    { label: t.value('index_sport_run'), value: t.value('index_sport_run') },
    { label: t.value('index_sport_ride'), value: t.value('index_sport_ride') },
    { label: t.value('index_sport_swim'), value: t.value('index_sport_swim') },
    { label: t.value('index_other'), value: t.value('index_other') }
  ])

  const analysisStatusOptions = computed(() => [
    { label: t.value('index_all_analysis'), value: undefined },
    { label: t.value('index_status_completed'), value: 'COMPLETED' },
    { label: t.value('index_status_pending'), value: 'PENDING' },
    { label: t.value('index_status_processing'), value: 'PROCESSING' },
    { label: t.value('index_status_not_started'), value: 'NOT_STARTED' }
  ])

  const sourceOptions = computed(() => [
    { label: t.value('index_all_sources'), value: undefined },
    { label: 'Intervals.icu', value: 'intervals' },
    { label: 'Strava', value: 'strava' },
    { label: 'Whoop', value: 'whoop' },
    { label: 'Garmin', value: 'garmin' }
  ])

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const { data: workoutTagsData } = (await useAsyncData<Array<{ value: string; count: number }>>(
    'workouts-tags',
    () => requestFetch('/api/workouts/tags')
  )) as any

  const tagOptions = computed(() =>
    (workoutTagsData.value || []).map((tag: any) => ({
      label: `${tag.value} (${tag.count})`,
      value: tag.value
    }))
  )

  // Fetch all workouts
  let latestFetch = 0

  async function fetchWorkouts() {
    const fetchId = ++latestFetch
    loading.value = true
    try {
      // Page through the whole history so All Time totals are complete
      const tags = selectedWorkoutTags.value.join(',') || undefined
      const workouts = await fetchAllPages<any>((offset, limit) =>
        $fetch<any, string & {}>('/api/workouts', { query: { limit, offset, tags } })
      )
      // A tag change while paging starts a newer fetch; drop this stale result
      if (fetchId !== latestFetch) return
      allWorkouts.value = workouts
    } catch (error) {
      if (fetchId !== latestFetch) return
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
  function atStartOfDay(date: Date): Date {
    const next = new Date(date)
    next.setHours(0, 0, 0, 0)
    return next
  }

  function atEndOfDay(date: Date): Date {
    const next = new Date(date)
    next.setHours(23, 59, 59, 999)
    return next
  }

  function differenceInDaysInclusive(start: Date, end: Date): number {
    const oneDay = 24 * 60 * 60 * 1000
    return Math.floor((atStartOfDay(end).getTime() - atStartOfDay(start).getTime()) / oneDay) + 1
  }

  function getSummaryPeriodWindow() {
    const now = getUserLocalDate()
    const currentEnd = atEndOfDay(now)
    let currentStart: Date
    let periodDays: number

    if (selectedPeriod.value === 'YTD') {
      currentStart = atStartOfDay(new Date(now.getFullYear(), 0, 1))
      periodDays = differenceInDaysInclusive(currentStart, currentEnd)
    } else {
      const days =
        typeof selectedPeriod.value === 'string'
          ? parseInt(selectedPeriod.value)
          : selectedPeriod.value
      periodDays = days || 30
      currentStart = atStartOfDay(new Date(now))
      currentStart.setDate(currentStart.getDate() - (periodDays - 1))
    }

    const previousStart = new Date(currentStart)
    previousStart.setDate(previousStart.getDate() - periodDays)
    const previousEnd = new Date(currentStart)
    previousEnd.setMilliseconds(previousEnd.getMilliseconds() - 1)

    return { currentStart, currentEnd, previousStart, previousEnd }
  }

  const summaryPeriodWindow = computed(() => getSummaryPeriodWindow())

  function inDateRange(date: Date, start: Date, end: Date): boolean {
    return date.getTime() >= start.getTime() && date.getTime() <= end.getTime()
  }

  const workoutsInCurrentPeriod = computed(() => {
    const { currentStart, currentEnd } = summaryPeriodWindow.value
    return allWorkouts.value.filter((w) => inDateRange(new Date(w.date), currentStart, currentEnd))
  })

  const workoutsInPreviousPeriod = computed(() => {
    const { previousStart, previousEnd } = summaryPeriodWindow.value
    return allWorkouts.value.filter((w) =>
      inDateRange(new Date(w.date), previousStart, previousEnd)
    )
  })

  function calcAvgScore(workouts: any[]): number | null {
    const withScores = workouts.filter(
      (w) => typeof w.overallScore === 'number' && w.overallScore > 0
    )
    if (withScores.length === 0) return null
    return withScores.reduce((sum, w) => sum + w.overallScore, 0) / withScores.length
  }

  function calcTotalHours(workouts: any[]): number {
    const totalSec = workouts.reduce((sum, w) => sum + (w.durationSec || 0), 0)
    return Math.round(totalSec / 3600)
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
    if (unit) return `${sign}${delta.toFixed(1)} ${unit}`
    return `${sign}${Math.round(delta)}`
  }

  function formatPercentDeltaLabel(current: number, previous: number): string {
    const delta = percentDelta(current, previous)
    if (delta === null) return t.value('index_no_prior_baseline')
    const sign = delta > 0 ? '+' : ''
    if (Math.abs(delta) < 0.1) return t.value('index_zero_vs_previous')
    return t.value('index_percent_vs_previous', { percent: `${sign}${delta.toFixed(0)}` })
  }

  function formatSummaryValue(
    metric: 'totalWorkouts' | 'analyzedWorkouts' | 'avgScore' | 'totalHours',
    value: number | null
  ): string {
    if (value === null || Number.isNaN(value)) return t.value('index_na')
    if (metric === 'avgScore') return `${value.toFixed(1)}`
    if (metric === 'totalHours') return `${Math.round(value)}h`
    return `${Math.round(value)}`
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
      workouts = workouts.filter((w) => w.type === filterType.value)
    }

    if (filterAnalysis.value) {
      if (filterAnalysis.value === 'NOT_STARTED') {
        workouts = workouts.filter((w) => !w.aiAnalysisStatus)
      } else {
        workouts = workouts.filter((w) => w.aiAnalysisStatus === filterAnalysis.value)
      }
    }

    if (filterSource.value) {
      workouts = workouts.filter((w) => w.source === filterSource.value)
    }

    return workouts
  })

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
    analyzingWorkouts.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/workouts/analyze-all', {
        method: 'POST'
      })
      refreshRuns()

      toast.add({
        title: t.value('analyzing_started_title'),
        description: response.message,
        color: 'success',
        icon: 'i-heroicons-check-circle'
      })
    } catch (error: any) {
      analyzingWorkouts.value = false
      toast.add({
        title: t.value('analyzing_failed_title'),
        description: error.data?.message || error.message || t.value('index_start_failed'),
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
    }
  }

  // Score trends and insights functionality
  const generatingExplanations = ref(false)
  const selectedPeriod = ref<string | number>(30)

  // Fetch workout trends data
  const { data: workoutTrendsData, pending: workoutTrendsLoading } = await useFetch(
    '/api/scores/workout-trends',
    {
      query: computed(() => ({
        days: selectedPeriod.value,
        tags: selectedWorkoutTags.value.join(',') || undefined
      }))
    }
  )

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
        icon: 'i-heroicons-sparkles'
      })
    } catch (error: any) {
      generatingExplanations.value = false
      toast.add({
        title: t.value('index_generation_failed'),
        description: error.data?.message || error.message || t.value('index_generate_failed_desc'),
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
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

    if (selectedWorkoutTags.value.length > 0) {
      modalData.value.explanation = t.value('index_tags_unavailable')
      return
    }

    try {
      const response: any = await $fetch<any, string & {}>('/api/scores/explanation', {
        query: {
          type: 'workout',
          period: selectedPeriod.value.toString(),
          metric: metricName
        }
      })

      if (response.cached === false && response.generating) {
        // Wait 3 seconds and retry
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const retryResponse: any = await $fetch<any, string & {}>('/api/scores/explanation', {
          query: {
            type: 'workout',
            period: selectedPeriod.value.toString(),
            metric: metricName
          }
        })
        modalData.value.analysisData = retryResponse.analysis
        modalData.value.explanation = null
      } else if (response.cached === false && !response.generating) {
        // Not cached and not generating (manual trigger required)
        modalData.value.explanation = response.message || t.value('index_no_insights')
      } else {
        modalData.value.analysisData = response.analysis
        modalData.value.explanation = null
      }
    } catch (error) {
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
      const type = w.type || t.value('index_other')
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
            'rgba(59, 130, 246, 0.8)', // blue for Run
            'rgba(34, 197, 94, 0.8)', // green for Ride
            'rgba(234, 179, 8, 0.8)', // yellow for Swim
            'rgba(168, 85, 247, 0.8)', // purple for Other
            'rgba(239, 68, 68, 0.8)', // red
            'rgba(6, 182, 212, 0.8)' // cyan
          ],
          borderColor: [
            'rgb(59, 130, 246)',
            'rgb(34, 197, 94)',
            'rgb(234, 179, 8)',
            'rgb(168, 85, 247)',
            'rgb(239, 68, 68)',
            'rgb(6, 182, 212)'
          ],
          borderWidth: 2
        }
      ]
    }
  })

  function toDateKey(date: Date): string {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  function toWeekStartMonday(date: Date): Date {
    const next = new Date(date)
    next.setHours(0, 0, 0, 0)
    const day = next.getDay()
    const offset = (day + 6) % 7
    next.setDate(next.getDate() - offset)
    return next
  }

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
    return Number(workout.trainingLoad ?? workout.tss ?? 0) || 0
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
    return `${sign}${delta.toFixed(0)}%${unit}`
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
    const today = getUserLocalDate()
    today.setHours(0, 0, 0, 0)

    const startDate = new Date(today)
    startDate.setDate(startDate.getDate() - 29)

    const labels: string[] = []
    const keys: string[] = []
    const values: number[] = []
    const indexByKey = new Map<string, number>()

    for (let i = 0; i < 30; i++) {
      const date = new Date(startDate)
      date.setDate(startDate.getDate() + i)
      labels.push(formatMonthDay(date))
      const key = toDateKey(date)
      keys.push(key)
      values.push(0)
      indexByKey.set(key, i)
    }

    allWorkouts.value.forEach((workout) => {
      const date = new Date(workout.date)
      const key = toDateKey(date)
      const index = indexByKey.get(key)
      if (index === undefined || values[index] === undefined) return
      values[index] += workloadScore(workout)
    })

    return {
      labels,
      keys,
      values,
      average: movingAverage(values, 7)
    }
  })

  const weeklySeries = computed(() => {
    const currentWeekStart = toWeekStartMonday(getUserLocalDate())
    const startWeek = new Date(currentWeekStart)
    startWeek.setDate(startWeek.getDate() - 7 * 7)

    const buckets = Array.from({ length: 8 }, (_, index) => {
      const start = new Date(startWeek)
      start.setDate(startWeek.getDate() + index * 7)
      return {
        start,
        key: toDateKey(start),
        label: formatMonthDay(start),
        score: 0,
        volumeHours: 0
      }
    })

    const indexByWeek = new Map(buckets.map((bucket, index) => [bucket.key, index]))

    allWorkouts.value.forEach((workout) => {
      const date = new Date(workout.date)
      const weekStart = toWeekStartMonday(date)
      const index = indexByWeek.get(toDateKey(weekStart))
      if (index === undefined || !buckets[index]) return

      buckets[index]!.score += workloadScore(workout)
      buckets[index]!.volumeHours += (workout.durationSec || 0) / 3600
    })

    return buckets
  })

  const trainingLoadData = computed(() => ({
    labels: dailyLoadSeries.value.labels,
    datasets: [
      {
        type: 'bar',
        label: t.value('index_daily_load'),
        data: dailyLoadSeries.value.values,
        backgroundColor: 'rgba(34, 197, 94, 0.65)',
        borderColor: 'rgba(34, 197, 94, 1)',
        borderWidth: 1.5,
        borderRadius: 4
      },
      {
        type: 'line',
        label: t.value('index_7d_average'),
        data: dailyLoadSeries.value.average,
        borderColor: 'rgba(16, 185, 129, 1)',
        backgroundColor: 'rgba(16, 185, 129, 0.2)',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.3
      }
    ]
  }))

  const weeklyVolumeData = computed(() => {
    const labels = weeklySeries.value.map((week) => week.label)
    const hours = weeklySeries.value.map((week) => week.volumeHours)
    const avg = movingAverage(hours, 4)

    return {
      labels,
      datasets: [
        {
          type: 'bar',
          label: t.value('index_weekly_hours'),
          data: hours,
          backgroundColor: 'rgba(99, 102, 241, 0.65)',
          borderColor: 'rgba(99, 102, 241, 1)',
          borderWidth: 1.5,
          borderRadius: 4
        },
        {
          type: 'line',
          label: t.value('index_4w_average'),
          data: avg,
          borderColor: 'rgba(79, 70, 229, 1)',
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: 'rgba(79, 70, 229, 1)',
          tension: 0.3
        }
      ]
    }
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
    if (relativeEffortStatus.value === 'below') return 'text-amber-500'
    if (relativeEffortStatus.value === 'above') return 'text-red-500'
    return 'text-emerald-500'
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
          backgroundColor: theme.isDark.value
            ? 'rgba(148, 163, 184, 0.18)'
            : 'rgba(148, 163, 184, 0.2)'
        },
        {
          type: 'line',
          label: t.value('index_weekly_score'),
          data: scores,
          borderColor: 'rgba(75, 85, 99, 0.45)',
          borderWidth: 1.5,
          pointRadius: (context: any) => (context.dataIndex === currentIndex ? 7 : 5),
          pointBorderWidth: 2,
          pointBorderColor: (context: any) =>
            context.dataIndex === currentIndex ? 'rgba(168, 85, 247, 1)' : 'rgba(17, 24, 39, 0.85)',
          pointBackgroundColor: (context: any) =>
            context.dataIndex === currentIndex ? 'rgba(168, 85, 247, 0.65)' : '#ffffff',
          tension: 0.2
        }
      ]
    }
  })

  const trainingLoadStats = computed(() => {
    const values = dailyLoadSeries.value.values
    const current = Math.round(sum(values.slice(-7)))
    const previous = Math.round(sum(values.slice(-14, -7)))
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
          color: '#94a3b8',
          padding: 15,
          font: {
            size: 10,
            weight: 'bold' as const
          },
          usePointStyle: true,
          pointStyle: 'circle'
        }
      },
      tooltip: {
        backgroundColor: theme.isDark.value ? '#111827' : '#ffffff',
        titleColor: theme.isDark.value ? '#f3f4f6' : '#111827',
        bodyColor: theme.isDark.value ? '#d1d5db' : '#374151',
        borderColor: theme.isDark.value ? '#374151' : '#e5e7eb',
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 11 }
      }
    }
  }))

  const baseComboChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: {
          color: '#94a3b8',
          font: {
            size: 10,
            weight: 'bold' as const
          },
          usePointStyle: true,
          pointStyle: 'circle',
          boxWidth: 6
        }
      },
      tooltip: {
        backgroundColor: theme.isDark.value ? '#111827' : '#ffffff',
        titleColor: theme.isDark.value ? '#f3f4f6' : '#111827',
        bodyColor: theme.isDark.value ? '#d1d5db' : '#374151',
        borderColor: theme.isDark.value ? '#374151' : '#e5e7eb',
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 11 }
      }
    },
    scales: {
      x: {
        grid: {
          display: false
        },
        ticks: {
          color: '#94a3b8',
          font: {
            size: 10,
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
          color: '#94a3b8',
          font: {
            size: 10,
            weight: 'bold' as const
          },
          maxTicksLimit: 5
        },
        grid: {
          color: theme.isDark.value ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)',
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
      color: theme.isDark.value ? '#94a3b8' : '#64748b',
      align: 'top' as const,
      anchor: 'end' as const,
      offset: 4,
      font: { size: 9, weight: 'bold' as const },
      formatter: (value: any) => Math.round(value)
    }

    opts.plugins.tooltip = {
      ...opts.plugins.tooltip,
      callbacks: {
        label: (context: any) => {
          if (context.dataset.label === t.value('index_7d_average')) {
            return t.value('index_7d_avg_tooltip', { value: context.parsed.y.toFixed(0) })
          }
          return t.value('index_load_tooltip', { value: context.parsed.y.toFixed(0) })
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
      color: theme.isDark.value ? '#94a3b8' : '#64748b',
      align: 'top' as const,
      anchor: 'end' as const,
      offset: 4,
      font: { size: 9, weight: 'bold' as const },
      formatter: (value: any) => value.toFixed(1)
    }

    opts.plugins.tooltip = {
      ...opts.plugins.tooltip,
      callbacks: {
        label: (context: any) => {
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
        color: theme.isDark.value ? '#94a3b8' : '#64748b',
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 4,
        font: { size: 9, weight: 'bold' as const },
        formatter: (value: any) => Math.round(value)
      },
      tooltip: {
        backgroundColor: theme.isDark.value ? '#111827' : '#ffffff',
        titleColor: theme.isDark.value ? '#f3f4f6' : '#111827',
        bodyColor: theme.isDark.value ? '#d1d5db' : '#374151',
        borderColor: theme.isDark.value ? '#374151' : '#e5e7eb',
        borderWidth: 1,
        callbacks: {
          label: (context: any) => {
            if (context.dataset.label !== t.value('index_weekly_score')) return null
            return t.value('index_score_tooltip', { value: Math.round(context.parsed.y) })
          },
          afterLabel: (context: any) => {
            if (context.dataset.label !== t.value('index_weekly_score')) return null
            return t.value('index_range_tooltip', { range: relativeEffortRangeLabel.value })
          }
        }
      },
      currentWeekMarker: {
        index: weeklySeries.value.length - 1,
        color: 'rgba(168, 85, 247, 0.9)',
        width: 2
      }
    },
    scales: {
      x: {
        grid: {
          color: theme.isDark.value ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.03)'
        },
        ticks: {
          color: '#6b7280',
          font: {
            size: 11,
            weight: 'bold' as const
          }
        },
        border: {
          display: false
        }
      },
      y: {
        beginAtZero: true,
        position: 'right' as const,
        ticks: {
          color: '#94a3b8',
          font: {
            size: 10,
            weight: 'bold' as const
          },
          maxTicksLimit: 5
        },
        grid: {
          color: theme.isDark.value ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)',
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
    { label: t.value('index_all_time'), value: 3650 }
  ])

  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const workoutsOverflowItems = computed(() => [
    [
      {
        label: t.value('index_tasks'),
        icon: 'i-heroicons-cpu-chip',
        onSelect: () => toggleTriggerMonitor()
      },
      {
        label: t.value('index_analyze_last_10'),
        icon: 'i-heroicons-cpu-chip',
        onSelect: () => {
          void analyzeAllWorkouts()
        }
      },
      ...periodOptions.value.map((option) => ({
        label: option.label,
        icon: 'i-heroicons-calendar-days',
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

  watch(selectedWorkoutTags, async () => {
    await Promise.all([fetchWorkouts(), refreshNuxtData('workout-trends')])
  })

  // Load data on mount
  onMounted(() => {
    fetchWorkouts()
  })
</script>
