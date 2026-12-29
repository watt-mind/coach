<template>
  <UDashboardPanel id="performance">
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
            <UDropdownMenu :items="menuItems" :content="{ align: 'end' }">
              <UButton
                icon="i-ph-dots-three-bold"
                :loading="generatingExplanations"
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
      <div class="relative space-y-4 sm:space-y-6">
        <PerformanceSettingsModal v-model:open="isPerformanceSettingsModalOpen" />

        <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ t('branding_title') }}
            </h1>
            <UiGarminCredit />
          </div>
          <div class="flex gap-2">
            <USelectMenu
              v-model="scope"
              :aria-label="$t({ key: 'data_scope', ns: 'a11y' })"
              :items="scopeOptions"
              value-key="value"
              label-key="label"
              class="min-w-0 flex-1 sm:w-52 sm:flex-none"
              size="sm"
              color="neutral"
              variant="outline"
            />
            <USelect
              v-model="period"
              :items="periodOptions"
              :aria-label="t('period_label')"
              class="min-w-0 flex-1 sm:w-36 sm:flex-none"
              size="sm"
              color="neutral"
              variant="outline"
            />
          </div>
        </div>

        <PerformancePmcCard
          v-if="sectionSettings.pmc?.visible !== false"
          :period="period"
          :note="scope === 'all' ? undefined : t('highlights_all_sports')"
          :settings="chartSettings.pmc"
          @settings="
            openChartSettings('pmc', t('pmc_title'), {
              max: 150,
              step: 5,
              showOverlays: false,
              showWellnessEventsOption: true
            })
          "
        />

        <PerformanceVolume
          v-if="sectionSettings.highlights?.visible !== false"
          :period="period"
          :sport="sport"
          :tags="tags"
        />

        <PerformanceFtpEvolutionCard
          v-if="sectionSettings.ftp?.visible !== false"
          v-model:period="ftpPeriod"
          :period-options="ftpPeriodOptions"
          :sport="sport"
          :tags="tags"
          :settings="chartSettings.ftp"
          @settings="
            openChartSettings('ftp', t('ftp_evolution_title'), {
              unit: 'W',
              max: 500,
              step: 10,
              showOverlays: false,
              showTypeOption: true,
              showEstimatedFtpOption: true
            })
          "
        />

        <PerformancePowerCurveCard
          v-if="sectionSettings.powerCurve?.visible !== false"
          :period="period"
          :sport="sport"
          :tags="tags"
          :settings="chartSettings.powerCurve"
          @settings="
            openChartSettings('powerCurve', t('power_curve_title'), {
              unit: 'W',
              max: 1500,
              step: 50,
              showOverlays: false,
              showFreshnessBandsOption: true
            })
          "
        />

        <PerformancePaceCurveCard
          v-if="showsPaceCurve"
          :period="period"
          :sport="sport"
          :tags="tags"
        />

        <PerformanceBestsSummary
          v-if="sectionSettings.records?.visible !== false && profileData?.personalBests?.length"
          :personal-bests="profileData.personalBests"
        />

        <div class="space-y-3">
          <UiFold
            v-if="sectionSettings.athleteProfile?.visible !== false"
            :title="t('profile_header')"
            :summary="profileSummary"
            section-id="athlete-profile"
          >
            <div v-if="profileLoading && !profileData" class="flex justify-center py-12">
              <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
            </div>
            <template v-else-if="profileData">
              <p v-if="profileData.scores?.lastUpdated" class="text-xs text-muted">
                {{ t('profile_sync', { date: formatDate(profileData.scores.lastUpdated) }) }}
              </p>
              <PerformanceScoreRows :rows="profileRows" @select="openProfileModal" />
            </template>
          </UiFold>

          <PerformanceEfficiencyCard
            v-if="sectionSettings.efficiency?.visible !== false"
            :period="period"
            :period-label="periodLabel"
            :sport="sport"
            :tags="tags"
            :settings="chartSettings.efficiency"
            @settings="
              openChartSettings('efficiency', t('efficiency_title'), {
                max: 5,
                step: 0.1,
                showOverlays: false
              })
            "
          />

          <PerformanceIntensityDistributionCard
            v-if="sectionSettings.distribution?.visible !== false"
            v-model:period="distributionPeriod"
            :period-options="distributionPeriodOptions"
            :sport="sport"
            :tags="tags"
            :settings="chartSettings.distribution"
            @settings="
              openChartSettings('distribution', t('intensity_dist_title'), {
                unit: 'h',
                max: 50,
                step: 1,
                showOverlays: false,
                defaultType: 'bar'
              })
            "
          />

          <PerformanceScoreSection
            v-if="sectionSettings.workoutScores?.visible !== false"
            :title="t('workout_header')"
            :summary="scoreSummary(workoutData?.summary?.avgOverall)"
            section-id="workout-scores"
            type="workout"
            :loading="workoutLoading"
            :rows="workoutRows"
            :scores="workoutScores"
            :data="workoutData?.workouts ?? []"
            :settings="chartSettings.performance"
            :trend-title="t('trajectory_workout_title')"
            :balance-title="t('execution_balance_header')"
            @select="selectWorkoutScore"
            @settings="
              openChartSettings('performance', t('trajectory_workout_title'), {
                max: 10,
                step: 1,
                showOverlays: false,
                showTypeOption: true
              })
            "
          />

          <PerformanceScoreSection
            v-if="sectionSettings.nutritionScores?.visible !== false && nutritionEnabled"
            :title="t('nutrition_header')"
            :summary="scoreSummary(nutritionData?.summary?.avgOverall)"
            section-id="nutrition-scores"
            type="nutrition"
            :loading="nutritionLoading"
            :rows="nutritionRows"
            :scores="nutritionScores"
            :data="nutritionData?.nutrition ?? []"
            :settings="chartSettings.nutrition"
            :trend-title="t('trajectory_nutrition_title')"
            :balance-title="t('score_balance')"
            @select="selectNutritionScore"
            @settings="
              openChartSettings('nutrition', t('trajectory_nutrition_title'), {
                max: 10,
                step: 1,
                showOverlays: false,
                showTypeOption: true
              })
            "
          />
        </div>

        <ScoreDetailModal
          v-model="showModal"
          :title="modalData.title"
          :score="modalData.score"
          :explanation="modalData.explanation"
          :analysis-data="modalData.analysisData"
          :color="modalData.color"
        />

        <ChartSettingsModal
          v-if="activeMetricSettings"
          :metric-key="activeMetricSettings.key"
          :title="activeMetricSettings.title"
          :group-key="'performanceCharts'"
          :unit="activeMetricSettings.unit"
          :max="activeMetricSettings.max"
          :step="activeMetricSettings.step"
          :show-overlays="activeMetricSettings.showOverlays"
          :show-type-option="activeMetricSettings.showTypeOption ?? false"
          :show-freshness-bands-option="activeMetricSettings.showFreshnessBandsOption"
          :show-estimated-ftp-option="activeMetricSettings.showEstimatedFtpOption"
          :show-wellness-events-option="activeMetricSettings.showWellnessEventsOption"
          :default-type="activeMetricSettings.defaultType"
          :defaults="defaultChartSettings[activeMetricSettings.key]"
          :open="!!activeMetricSettings"
          @update:open="activeMetricSettings = null"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { hasExplanationPeriod } from '~/utils/score-explanations'
  import { useDebounceFn } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import ChartSettingsModal from '~/components/charts/ChartSettingsModal.vue'
  import PerformanceSettingsModal from '~/components/performance/PerformanceSettingsModal.vue'
  import PerformancePmcCard from '~/components/performance/PerformancePmcCard.vue'
  import PerformanceVolume from '~/components/performance/PerformanceVolume.vue'
  import { hasRunningPace } from '#shared/sport-family'
  import PerformancePaceCurveCard from '~/components/performance/PerformancePaceCurveCard.vue'
  import PerformancePowerCurveCard from '~/components/performance/PerformancePowerCurveCard.vue'
  import PerformanceEfficiencyCard from '~/components/performance/PerformanceEfficiencyCard.vue'
  import PerformanceFtpEvolutionCard from '~/components/performance/PerformanceFtpEvolutionCard.vue'
  import PerformanceIntensityDistributionCard from '~/components/performance/PerformanceIntensityDistributionCard.vue'
  import PerformanceScoreRows from '~/components/performance/PerformanceScoreRows.vue'
  import PerformanceScoreSection from '~/components/performance/PerformanceScoreSection.vue'
  import PerformanceBestsSummary from '~/components/performance/PerformanceBestsSummary.vue'

  const { serverError } = useServerMessage()
  const { showQuotaPaywall } = useQuotaPaywall()

  const { t } = useTranslate('performance')
  const { activityTypeLabel } = useEnumLabel()
  const { t: tCommon } = useTranslate('common')

  const userStore = useUserStore()
  const { formatDate } = useFormat()

  const activeMetricSettings = ref<{
    key: string
    title: string
    unit?: string
    max?: number
    step?: number
    showOverlays?: boolean
    showTypeOption?: boolean
    showFreshnessBandsOption?: boolean
    showEstimatedFtpOption?: boolean
    showWellnessEventsOption?: boolean
    defaultType?: 'line' | 'bar'
  } | null>(null)

  const defaultChartSettings: any = {
    pmc: {
      smooth: true,
      yScale: 'dynamic',
      yMin: 0,
      showWellnessEvents: true,
      showDailyCheckins: true
    },
    powerCurve: { smooth: true, showFreshnessBands: true, yScale: 'dynamic', yMin: 0 },
    efficiency: { smooth: true, showPoints: true, yScale: 'dynamic', yMin: 0 },
    ftp: {
      type: 'line',
      smooth: false,
      showPoints: true,
      showEstimatedFtp: true,
      yScale: 'dynamic',
      yMin: 0
    },
    distribution: { type: 'bar', yScale: 'dynamic', yMin: 0 },
    performance: { smooth: true, showPoints: false, yScale: 'dynamic', yMin: 0 },
    nutrition: { smooth: true, showPoints: false, yScale: 'dynamic', yMin: 0 }
  }

  const chartSettings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.performanceCharts || {}
    const merged: any = {}
    for (const key in defaultChartSettings) {
      merged[key] = {
        ...defaultChartSettings[key],
        ...(userSettings[key] || {})
      }
    }
    return merged
  })

  const defaultSectionSettings = computed(() => ({
    highlights: { visible: true },
    athleteProfile: { visible: true },
    records: { visible: true },
    pmc: { visible: true },
    powerCurve: { visible: userStore.usesPower },
    paceCurve: { visible: true },
    efficiency: { visible: true },
    ftp: { visible: userStore.usesPower },
    distribution: { visible: true },
    workoutScores: { visible: true },
    nutritionScores: { visible: true }
  }))

  const sectionSettings = computed(() => {
    const userSections = userStore.user?.dashboardSettings?.performanceSections || {}
    const merged: any = {}
    for (const key in defaultSectionSettings.value) {
      merged[key] = {
        ...defaultSectionSettings.value[key as keyof typeof defaultSectionSettings.value],
        ...(userSections[key] || {})
      }
    }
    return merged
  })

  function openChartSettings(key: string, title: string, options: any = {}) {
    activeMetricSettings.value = { key, title, ...options }
  }

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  useHead(
    computed(() => ({
      title: t.value('page_title'),
      meta: [
        { name: 'description', content: t.value('meta_description') },
        { property: 'og:title', content: `${t.value('page_title')} | Coach Watts` },
        { property: 'og:description', content: t.value('meta_description') }
      ]
    }))
  )

  // One sport and one period for the whole page.
  const period = ref<number | string>(90)
  const scope = ref<string>('all')
  const scopeToSport = (value: string) =>
    value === 'all' || value.startsWith('tag:') ? 'all' : value
  const scopeToTags = (value: string) => (value.startsWith('tag:') ? [value.slice(4)] : [])
  const sport = computed(() => scopeToSport(scope.value))
  const tags = computed(() => scopeToTags(scope.value))

  // These requests are independent; start them together instead of creating a waterfall.
  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const [sportsResult, workoutTagsResult, profileResult, workoutResult, nutritionResult] =
    await Promise.all([
      useAsyncData<string[]>('workouts-sports', () => requestFetch('/api/workouts/sports')),
      useAsyncData<Array<{ value: string; count: number }>>('workouts-tags', () =>
        requestFetch('/api/workouts/tags')
      ),
      useAsyncData<AthleteProfile>('athlete-profile', () =>
        requestFetch('/api/scores/athlete-profile')
      ),
      useAsyncData(
        'workout-trends',
        () =>
          requestFetch('/api/scores/workout-trends', {
            query: {
              days: period.value,
              sport: sport.value,
              tags: joinTagQuery(tags.value)
            }
          }),
        { watch: [period, scope] }
      ),
      useAsyncData(
        'nutrition-trends',
        () =>
          requestFetch('/api/scores/nutrition-trends', {
            query: {
              days: period.value
            }
          }),
        { watch: [period] }
      )
    ])

  const { data: sportsData } = sportsResult as any
  const { data: workoutTagsData } = workoutTagsResult as any
  const sportOptions = computed(() => {
    const options = [{ label: t.value('highlights_all_sports'), value: 'all' }]
    if (sportsData.value) {
      sportsData.value.forEach((sport: string) => {
        options.push({ label: activityTypeLabel(sport), value: sport })
      })
    }
    return options
  })

  // For athletes who run, and not for the choice of another sport
  const showsPaceCurve = computed(
    () =>
      sectionSettings.value.paceCurve?.visible !== false &&
      (sport.value === 'all'
        ? Boolean(sportsData.value?.some((type: string) => hasRunningPace(type)))
        : hasRunningPace(sport.value))
  )

  const availableWorkoutTags = computed(() =>
    (workoutTagsData.value || []).map((tag: any) => ({
      label: `${tag.value} (${tag.count})`,
      value: tag.value
    }))
  )

  const scopeOptions = computed(() => {
    const groups: Array<Array<{ label: string; value?: string; type?: 'label' }>> = [
      [
        { label: t.value('scope_sports'), type: 'label' },
        ...sportOptions.value.map((option) => ({ label: option.label, value: option.value }))
      ]
    ]

    if (availableWorkoutTags.value.length > 0) {
      groups.push([
        { label: t.value('scope_tags'), type: 'label' },
        ...availableWorkoutTags.value.map((tag: any) => ({
          label: tag.label,
          value: `tag:${tag.value}`
        }))
      ])
    }

    return groups
  })

  const periodOptions = computed(() => [
    { label: t.value('period_7_days'), value: 7 },
    { label: t.value('period_14_days'), value: 14 },
    { label: t.value('period_30_days'), value: 30 },
    { label: t.value('period_60_days'), value: 60 },
    { label: t.value('period_90_days'), value: 90 },
    { label: t.value('period_180_days'), value: 180 },
    { label: t.value('period_ytd'), value: 'YTD' },
    { label: t.value('period_all_time'), value: 3650 }
  ])
  const periodLabel = computed(
    () => periodOptions.value.find((option) => option.value === period.value)?.label ?? ''
  )

  const ftpPeriod = ref<number | string>(12)
  const ftpPeriodOptions = computed(() => [
    { label: t.value('period_3_months'), value: 3 },
    { label: t.value('period_6_months'), value: 6 },
    { label: t.value('period_12_months'), value: 12 },
    { label: t.value('period_24_months'), value: 24 },
    { label: t.value('period_ytd'), value: 'YTD' },
    { label: t.value('period_all_time'), value: 3650 }
  ])

  const distributionPeriod = ref<number | string>(12)
  const distributionPeriodOptions = computed(() => [
    { label: t.value('period_4_weeks'), value: 4 },
    { label: t.value('period_8_weeks'), value: 8 },
    { label: t.value('period_12_weeks'), value: 12 },
    { label: t.value('period_24_weeks'), value: 24 },
    { label: t.value('period_ytd'), value: 'YTD' },
    { label: t.value('period_all_time'), value: 3650 }
  ])

  interface AthleteProfile {
    personalBests?: any[]
    scores?: {
      lastUpdated?: string
      currentFitness?: number
      currentFitnessExplanation?: string
      currentFitnessExplanationJson?: any
      recoveryCapacity?: number
      recoveryCapacityExplanation?: string
      recoveryCapacityExplanationJson?: any
      nutritionCompliance?: number
      nutritionComplianceExplanation?: string
      nutritionComplianceExplanationJson?: any
      trainingConsistency?: number
      trainingConsistencyExplanation?: string
      trainingConsistencyExplanationJson?: any
    }
  }

  const {
    data: profileData,
    pending: profileLoading,
    refresh: refreshProfile
  } = profileResult as any
  const {
    data: workoutData,
    pending: workoutLoading,
    refresh: refreshWorkoutTrends
  } = workoutResult as any
  const {
    data: nutritionData,
    pending: nutritionLoading,
    refresh: refreshNutritionTrends
  } = nutritionResult as any
  // Modal state
  const showModal = ref(false)
  const loadingExplanation = ref(false)
  const generatingExplanations = ref(false)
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

  // Cache for explanations to avoid refetching
  const workoutExplanations = ref<Record<string, any>>({})
  const nutritionExplanations = ref<Record<string, any>>({})

  // The modal is shared: only the score opened last may fill it
  let latestModalRequest = 0

  // Toast for notifications
  const toast = useToast()

  // Handle score card click with structured data
  const openModalWithStructured = (
    data: {
      title: string
      score?: number | null
      explanation?: string | null
      color?: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'cyan'
    },
    structuredData?: any
  ) => {
    latestModalRequest++
    loadingExplanation.value = false
    modalData.value = {
      title: data.title,
      score: data.score ?? null,
      explanation: structuredData ? null : (data.explanation ?? null),
      analysisData: structuredData || undefined,
      color: data.color
    }
    showModal.value = true
  }

  // Map display titles to metric names
  const getWorkoutMetricName = (title: string): string => {
    const isTReady = typeof t.value === 'function'
    if (!isTReady) return 'overall'

    if (title === t.value('workout_overall_full')) return 'overall'
    if (title === t.value('workout_technical_full')) return 'technical'
    if (title === t.value('workout_effort_full')) return 'effort'
    if (title === t.value('workout_pacing_full')) return 'pacing'
    if (title === t.value('workout_execution_full')) return 'execution'

    return 'overall'
  }

  // Handle workout aggregate score click - fetch from database or trigger generation
  const openWorkoutModal = async (title: string, score: number | null, color?: string) => {
    if (!score || !workoutData.value) return

    modalData.value = {
      title,
      score,
      explanation: t.value('loading_insights'),
      analysisData: undefined,
      color: color as any
    }
    showModal.value = true
    loadingExplanation.value = true
    const request = ++latestModalRequest

    if (sport.value !== 'all' || tags.value.length > 0 || !hasExplanationPeriod(period.value)) {
      modalData.value.explanation = t.value('insights_unavailable_selection')
      loadingExplanation.value = false
      return
    }

    const metric = getWorkoutMetricName(title)
    const cacheKey = `${period.value}-${scope.value}-${metric}-${score}`

    // Check memory cache first
    if (workoutExplanations.value[cacheKey]) {
      modalData.value.analysisData = workoutExplanations.value[cacheKey]
      modalData.value.explanation = null
      loadingExplanation.value = false
      return
    }

    try {
      // Fetch from database (or trigger generation if not available)
      const response: any = await $fetch<any, string & {}>('/api/scores/explanation', {
        query: {
          type: 'workout',
          period: period.value,
          metric,
          score
        }
      })

      if (request !== latestModalRequest) return

      if (response.cached && response.analysis) {
        // Explanation was found in database
        workoutExplanations.value[cacheKey] = response.analysis
        modalData.value.analysisData = response.analysis
        modalData.value.explanation = null
      } else if (response.generating) {
        // Explanation is being generated - show message
        modalData.value.explanation = t.value('generating_insights_wait')
        refreshRuns()
      } else {
        // Not cached and not generating (manual trigger required)
        modalData.value.explanation = t.value('no_insights_available')
      }
    } catch (error) {
      if (request !== latestModalRequest) return
      console.error('Error fetching workout explanation:', error)
      modalData.value.explanation = t.value('failed_to_load_explanation')
    } finally {
      if (request === latestModalRequest && !modalData.value.explanation?.includes('Generating')) {
        loadingExplanation.value = false
      }
    }
  }

  // Map display titles to metric names
  const getNutritionMetricName = (title: string): string => {
    const isTReady = typeof t.value === 'function'
    if (!isTReady) return 'overall'

    if (title === t.value('nutrition_overall_full')) return 'overall'
    if (title === t.value('nutrition_macro_full')) return 'macroBalance'
    if (title === t.value('nutrition_quality_full')) return 'quality'
    if (title === t.value('nutrition_adherence_full')) return 'adherence'
    if (title === t.value('nutrition_hydration_full')) return 'hydration'

    return 'overall'
  }

  // Handle nutrition aggregate score click - fetch from database or trigger generation
  const openNutritionModal = async (title: string, score: number | null, color?: string) => {
    if (!score || !nutritionData.value) return

    modalData.value = {
      title,
      score,
      explanation: t.value('loading_insights'),
      analysisData: undefined,
      color: color as any
    }
    showModal.value = true
    loadingExplanation.value = true
    const request = ++latestModalRequest

    if (!hasExplanationPeriod(period.value)) {
      modalData.value.explanation = t.value('insights_unavailable_selection')
      loadingExplanation.value = false
      return
    }

    const metric = getNutritionMetricName(title)
    const cacheKey = `${period.value}-${scope.value}-${metric}-${score}`

    // Check memory cache first
    if (nutritionExplanations.value[cacheKey]) {
      modalData.value.analysisData = nutritionExplanations.value[cacheKey]
      modalData.value.explanation = null
      loadingExplanation.value = false
      return
    }

    try {
      // Fetch from database (or trigger generation if not available)
      const response: any = await $fetch<any, string & {}>('/api/scores/explanation', {
        query: {
          type: 'nutrition',
          period: period.value,
          metric,
          score
        }
      })

      if (request !== latestModalRequest) return

      if (response.cached && response.analysis) {
        // Explanation was found in database
        nutritionExplanations.value[cacheKey] = response.analysis
        modalData.value.analysisData = response.analysis
        modalData.value.explanation = null
      } else if (response.generating) {
        // Explanation is being generated - show message
        modalData.value.explanation = t.value('generating_insights_wait')
        refreshRuns()
      } else {
        // Not cached and not generating (manual trigger required)
        modalData.value.explanation = t.value('no_insights_available')
      }
    } catch (error) {
      if (request !== latestModalRequest) return
      console.error('Error fetching nutrition explanation:', error)
      modalData.value.explanation = t.value('failed_to_load_explanation')
    } finally {
      if (request === latestModalRequest && !modalData.value.explanation?.includes('Generating')) {
        loadingExplanation.value = false
      }
    }
  }

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted } = useUserRunsState()
  onTaskCompleted('generate-athlete-profile', () => refreshProfile())
  onTaskCompleted('rebuild-personal-bests', () => refreshProfile())
  // Many analyses can end in a row: the trends are loaded once for all of them
  const refreshWorkoutScores = useDebounceFn(() => refreshWorkoutTrends(), 2000)
  const refreshNutritionScores = useDebounceFn(() => refreshNutritionTrends(), 2000)
  onTaskCompleted('analyze-workout', () => refreshWorkoutScores())
  onTaskCompleted('analyze-nutrition', () => refreshNutritionScores())

  // Generate explanations function
  const generateExplanations = async () => {
    generatingExplanations.value = true
    try {
      await $fetch<any, string & {}>('/api/scores/generate-explanations', { method: 'POST' })
      refreshRuns()

      toast.add({
        title: t.value('toast_generation_started_title'),
        description: t.value('toast_generation_started_desc'),
        color: 'success',
        icon: 'i-ph-sparkle-bold'
      })

      // Clear the caches so fresh explanations will be fetched
      workoutExplanations.value = {}
      nutritionExplanations.value = {}
    } catch (error: any) {
      generatingExplanations.value = false
      if ((error?.statusCode ?? error?.status) === 429) {
        await showQuotaPaywall({ operation: 'score_explanations', reason: 'quota_exceeded' })
        return
      }
      toast.add({
        title: t.value('generation_failed'),
        description: serverError(error) || tCommon.value('please_try_again'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  const refreshCurrentModal = async () => {
    if (!showModal.value || !modalData.value) return

    // Identify if it is a workout or nutrition modal based on title/context
    const title = modalData.value.title
    const isWorkout = [
      t.value('workout_overall_full'),
      t.value('workout_technical_full'),
      t.value('workout_effort_full'),
      t.value('workout_pacing_full'),
      t.value('workout_execution_full')
    ].includes(title)

    const isNutrition = [
      t.value('nutrition_overall_full'),
      t.value('nutrition_macro_full'),
      t.value('nutrition_quality_full'),
      t.value('nutrition_adherence_full'),
      t.value('nutrition_hydration_full')
    ].includes(title)

    if (isWorkout) {
      await openWorkoutModal(title, modalData.value.score, modalData.value.color)
    } else if (isNutrition) {
      await openNutritionModal(title, modalData.value.score, modalData.value.color)
    }
  }

  // Listen for completion
  useScoreExplanationResults({
    async refresh() {
      generatingExplanations.value = false
      workoutExplanations.value = {}
      nutritionExplanations.value = {}
      if (showModal.value) await refreshCurrentModal()
    },
    ready() {
      toast.add({
        title: t.value('toast_insights_ready_title'),
        description: t.value('toast_insights_ready_desc'),
        color: 'success',
        icon: 'i-ph-seal-check-bold'
      })
    },
    failed(run) {
      toast.add({
        title: t.value('toast_generation_failed_title'),
        description: run.error?.message || tCommon.value('please_try_again'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  })

  type ScoreColor = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'cyan'

  const PROFILE_SCORES = [
    { key: 'currentFitness', title: 'profile_fitness_title', color: 'blue' },
    { key: 'recoveryCapacity', title: 'profile_recovery_title', color: 'green' },
    { key: 'nutritionCompliance', title: 'profile_nutrition_title', color: 'purple' },
    { key: 'trainingConsistency', title: 'profile_consistency_title', color: 'orange' }
  ] as const

  const WORKOUT_SCORES = [
    { key: 'overall', field: 'avgOverall', color: 'yellow', title: 'workout_overall' },
    { key: 'technical', field: 'avgTechnical', color: 'blue', title: 'workout_technical' },
    { key: 'effort', field: 'avgEffort', color: 'red', title: 'workout_effort' },
    { key: 'pacing', field: 'avgPacing', color: 'green', title: 'workout_pacing' },
    { key: 'execution', field: 'avgExecution', color: 'purple', title: 'workout_execution' }
  ] as const

  const NUTRITION_SCORES = [
    { key: 'overall', field: 'avgOverall', color: 'yellow', title: 'nutrition_overall' },
    { key: 'macroBalance', field: 'avgMacroBalance', color: 'blue', title: 'nutrition_macro' },
    { key: 'quality', field: 'avgQuality', color: 'green', title: 'nutrition_quality' },
    { key: 'adherence', field: 'avgAdherence', color: 'purple', title: 'nutrition_adherence' },
    { key: 'hydration', field: 'avgHydration', color: 'cyan', title: 'nutrition_hydration' }
  ] as const

  const profileRows = computed(() =>
    PROFILE_SCORES.filter(
      (item) => item.key !== 'nutritionCompliance' || nutritionEnabled.value
    ).map((item) => {
      const scores = profileData.value?.scores as any
      return {
        key: item.key,
        title: t.value(item.title),
        score: scores?.[item.key] as number | undefined,
        clickable:
          scores?.[item.key] != null &&
          Boolean(scores?.[`${item.key}ExplanationJson`] || scores?.[`${item.key}Explanation`])
      }
    })
  )

  const profileSummary = computed(() => {
    const scored = profileRows.value.filter((row) => row.score != null)
    if (!scored.length) return t.value('score_no_data')
    const lowest = scored.reduce((low, row) => (row.score! < low.score! ? row : low))
    return t.value('fold_lowest_score', { name: lowest.title, score: lowest.score! })
  })

  const scoreSummary = (score?: number | null) =>
    score
      ? `${t.value('fold_overall_score', { score: formatNumber(score, 1, { trimZeros: true }) })} · ${periodLabel.value}`
      : periodLabel.value

  function openProfileModal(key: string) {
    const item = PROFILE_SCORES.find((score) => score.key === key)!
    const scores = profileData.value?.scores as any
    openModalWithStructured(
      {
        title: t.value(item.title),
        score: scores?.[key],
        explanation: scores?.[`${key}Explanation`],
        color: item.color
      },
      scores?.[`${key}ExplanationJson`]
    )
  }

  const workoutRows = computed(() =>
    WORKOUT_SCORES.map((item) => ({
      key: item.key,
      title: t.value(`${item.title}_title`),
      score: workoutData.value?.summary?.[item.field],
      clickable: Boolean(workoutData.value?.summary?.[item.field])
    }))
  )
  const nutritionRows = computed(() =>
    NUTRITION_SCORES.map((item) => ({
      key: item.key,
      // Overall is named like the workout one.
      title: t.value(item.key === 'overall' ? 'workout_overall_title' : `${item.title}_title`),
      score: nutritionData.value?.summary?.[item.field],
      clickable: Boolean(nutritionData.value?.summary?.[item.field])
    }))
  )

  const radarScores = (items: ReadonlyArray<{ key: string; field: string }>, summary: any) =>
    Object.fromEntries(items.map((item) => [item.key, summary?.[item.field]]))
  const workoutScores = computed(() => radarScores(WORKOUT_SCORES, workoutData.value?.summary))
  const nutritionScores = computed(() =>
    radarScores(NUTRITION_SCORES, nutritionData.value?.summary)
  )

  function selectWorkoutScore(key: string) {
    const item = WORKOUT_SCORES.find((score) => score.key === key)!
    void openWorkoutModal(
      t.value(`${item.title}_full`),
      workoutData.value?.summary?.[item.field],
      item.color as ScoreColor
    )
  }

  function selectNutritionScore(key: string) {
    const item = NUTRITION_SCORES.find((score) => score.key === key)!
    void openNutritionModal(
      t.value(`${item.title}_full`),
      nutritionData.value?.summary?.[item.field],
      item.color as ScoreColor
    )
  }

  const isPerformanceSettingsModalOpen = ref(false)

  const menuItems = computed(() => [
    {
      label: t.value('nav_customize'),
      icon: 'i-ph-sliders-horizontal-bold',
      onSelect: () => {
        isPerformanceSettingsModalOpen.value = true
      }
    },
    {
      label: t.value('nav_generate_insights'),
      icon: 'i-ph-sparkle-bold',
      disabled: generatingExplanations.value,
      onSelect: () => {
        void generateExplanations()
      }
    }
  ])
</script>
