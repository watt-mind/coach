<template>
  <UCard v-if="isOnboarded" :ui="{ root: 'rounded-xl' }" class="flex flex-col overflow-hidden">
    <template #header>
      <div class="flex items-center justify-between w-full">
        <div class="flex items-center gap-2">
          <h3 class="text-base font-semibold text-highlighted">
            <span class="hidden sm:inline">{{ t('performance_scores_header') }}</span>
            <span class="sm:hidden">{{ t('navigation_performance') }}</span>
          </h3>
        </div>
        <div class="flex items-center gap-1">
          <UButton
            :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-ph-gear-six-bold"
            @click="
              () => {
                showSettingsModal = true
              }
            "
          />
        </div>
      </div>
    </template>

    <!-- Loading skeleton -->
    <div v-if="loadingScores" class="animate-pulse flex-grow divide-y divide-default">
      <div
        v-for="i in 4"
        :key="i"
        class="flex justify-between items-center py-3 first:pt-0 last:pb-0"
      >
        <div class="h-3 bg-accented rounded w-24" />
        <div class="h-6 bg-accented rounded w-12" />
      </div>
    </div>

    <!-- Actual scores data -->
    <div v-else-if="profileScores || pmcSummary" class="flex-grow">
      <ul class="grid grid-cols-1 gap-x-10 sm:max-lg:grid-cols-2">
        <li v-for="(score, key) in visibleScoreOptions" :key="key" class="border-b border-default">
          <UTooltip :text="score.description" :content="{ side: 'top' }">
            <button
              type="button"
              class="group flex w-full items-center justify-between gap-3 py-3 text-left"
              @click="
                () => {
                  void openScoreModal(key as string)
                }
              "
            >
              <span class="min-w-0">
                <span
                  class="block text-sm font-medium text-highlighted transition-colors group-hover:text-primary"
                  >{{ score.label }}</span
                >
                <span v-if="score.sublabel" class="block text-xs text-muted">{{
                  score.sublabel
                }}</span>
              </span>
              <span class="flex shrink-0 items-center gap-2">
                <TrendIndicator
                  v-if="
                    settings.showTrends &&
                    getCurrentValue(key as string) != null &&
                    getHistory(key as string).length > 1
                  "
                  :current="getCurrentValue(key as string) ?? 0"
                  :previous="getHistory(key as string)"
                  :type="trendType(key as string)"
                  compact
                  icon-only
                />
                <span class="text-xl font-semibold tabular-nums text-highlighted">
                  <template v-if="key === 'tsb' && (getCurrentValue(key as string) ?? 0) > 0"
                    >+</template
                  >{{ formatScoreValue(key as string) }}
                </span>
              </span>
            </button>
          </UTooltip>
        </li>
      </ul>

      <p v-if="profileScores?.lastUpdated" class="pt-3 text-xs text-muted">
        {{
          t(
            profileScores.lastUpdateFailed
              ? 'performance_scores_analysis_stale'
              : 'performance_scores_analysis_current',
            { date: formatScoreDate(profileScores.lastUpdated) }
          )
        }}
      </p>
    </div>

    <!-- No scores yet -->
    <div v-else class="text-center py-4 flex-grow">
      <p class="text-sm text-muted">{{ t('performance_scores_empty_message') }}</p>
    </div>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        block
        @click="
          () => {
            void $emit('open-training-load')
          }
        "
      >
        {{ t('performance_scores_view_analysis') }}
      </UButton>
    </template>

    <LazyDashboardPerformanceScoresSettingsModal
      v-if="hasSettingsModalOpened"
      v-model:open="showSettingsModal"
    />
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { calendarDaysBetween } from '#shared/event-dates'
  import type { TrendType } from '~/composables/useTrend'

  const { t } = useTranslate('dashboard')
  const integrationStore = useIntegrationStore()
  const userStore = useUserStore()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )
  const { getScoreColor: getScoreBadgeColor } = useScoreColor()
  const { formatDate } = useFormat()
  const { dayKey, timezone } = useAthleteDay()

  const isOnboarded = computed(() => {
    // 1. Check if Intervals is connected (current behavior)
    if (integrationStore.intervalsConnected) return true

    // 2. Check if ANY integration is connected (Authorized Application)
    if ((integrationStore.integrationStatus?.integrations?.length || 0) > 0) return true

    // 3. Check if user has ANY data (Workouts, Nutrition, or Wellness)
    if (
      userStore.dataSyncStatus?.workouts ||
      userStore.dataSyncStatus?.nutrition ||
      userStore.dataSyncStatus?.wellness
    )
      return true

    return false
  })

  const props = defineProps<{
    pmcData?: any
    pmcLoading?: boolean
  }>()

  const emit = defineEmits(['open-score-modal', 'open-training-load'])

  // Scores exist for any onboarded athlete, regardless of integration provider.
  const {
    data: scoresData,
    pending: loadingScores,
    refresh: refreshScores
  } = (useFetch as any)('/api/scores/athlete-profile', {
    lazy: true,
    server: false,
    immediate: false,
    watch: false
  })

  const profileScores = computed(() => scoresData.value?.scores || null)
  const scoresHistory = computed(() => scoresData.value?.history || [])
  const trainingLoadDisplayMode = computed(
    () => userStore.user?.dashboardSettings?.trainingLoad?.displayMode || 'adjusted'
  )

  // Settings State
  const showSettingsModal = ref(false)
  const hasSettingsModalOpened = useOpenedOnce(showSettingsModal)

  const defaultSettings = {
    showTrends: true,
    visibleScores: {
      currentFitness: true,
      recoveryCapacity: true,
      nutritionCompliance: true,
      trainingConsistency: true,
      ctl: false,
      atl: false,
      tsb: false,
      avgTss: false
    }
  }

  const settings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.performanceScores
    if (userSettings) {
      return {
        ...defaultSettings,
        ...userSettings,
        visibleScores: {
          ...defaultSettings.visibleScores,
          ...(userSettings.visibleScores || {})
        }
      }
    }
    return defaultSettings
  })

  const needsPmc = computed(() => {
    const visible = settings.value.visibleScores || defaultSettings.visibleScores
    return Boolean(visible.ctl || visible.atl || visible.tsb || visible.avgTss)
  })

  // The shared data covers eight days, which would change the seven-day average.
  const hasProvidedPmc = computed(
    () => props.pmcData !== undefined && !settings.value.visibleScores?.avgTss
  )

  // Fetch PMC data for CTL/ATL/TSB/avgTSS only when at least one PMC score is visible
  const {
    data: fetchedPmcData,
    pending: fetchedLoadingPMC,
    refresh: refreshPmc
  } = (useFetch as any)('/api/performance/pmc', {
    lazy: true,
    server: false,
    query: computed(() => ({
      days: 7,
      displayMode: trainingLoadDisplayMode.value
    })),
    immediate: false,
    watch: false
  })

  const pmcData = computed(() => (hasProvidedPmc.value ? props.pmcData : fetchedPmcData.value))
  const loadingPMC = computed(() =>
    hasProvidedPmc.value ? Boolean(props.pmcLoading) : fetchedLoadingPMC.value
  )

  watch(
    isOnboarded,
    (onboarded) => {
      if (onboarded) {
        void refreshScores()
      }
    },
    { immediate: true }
  )

  watch(
    [isOnboarded, needsPmc, trainingLoadDisplayMode, hasProvidedPmc],
    ([onboarded, shouldFetchPmc]) => {
      if (!hasProvidedPmc.value && onboarded && shouldFetchPmc) {
        void refreshPmc()
      }
    },
    { immediate: true }
  )

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()
  onTaskCompleted('generate-athlete-profile', () => refreshScores())
  onTaskFailed('generate-athlete-profile', () => refreshScores())

  defineExpose({
    refresh: () =>
      Promise.all([
        refreshScores(),
        !hasProvidedPmc.value && needsPmc.value ? refreshPmc() : Promise.resolve()
      ])
  })

  const pmcSummary = computed(() => pmcData.value?.summary || null)
  const pmcHistory = computed(() => pmcData.value?.data || [])

  // A form that is high for lack of training is no gain, so a rise in it is neither good nor bad.
  const isDetrained = computed(() => pmcSummary.value?.formStatus === 'No Fitness')

  function trendType(key: string): TrendType {
    if (key === 'atl') return 'lower-is-better'
    return key === 'tsb' && isDetrained.value ? 'neutral' : 'higher-is-better'
  }

  // Computed visible scores
  const allScoreConfigs = computed(() => ({
    currentFitness: {
      label: t.value('score_label_fitness'),
      sublabel: t.value('score_sublabel_fitness'),
      description: t.value('score_desc_fitness')
    },
    recoveryCapacity: {
      label: t.value('score_label_recovery'),
      sublabel: t.value('score_sublabel_recovery'),
      description: t.value('score_desc_recovery')
    },
    nutritionCompliance: {
      label: t.value('score_label_nutrition'),
      sublabel: t.value('score_sublabel_nutrition'),
      description: t.value('score_desc_nutrition')
    },
    trainingConsistency: {
      label: t.value('score_label_consistency'),
      sublabel: t.value('score_sublabel_consistency'),
      description: t.value('score_desc_consistency')
    },
    ctl: {
      label: t.value('score_label_ctl'),
      sublabel: t.value('score_sublabel_ctl'),
      description: t.value('score_desc_ctl')
    },
    atl: {
      label: t.value('score_label_atl'),
      sublabel: t.value('score_sublabel_atl'),
      description: t.value('score_desc_atl')
    },
    tsb: {
      label: t.value('score_label_tsb'),
      sublabel: t.value('score_sublabel_tsb'),
      description: t.value(isDetrained.value ? 'score_desc_tsb_resting' : 'score_desc_tsb')
    },
    avgTss: {
      label: t.value('score_label_avg_tss'),
      sublabel: t.value('score_sublabel_avg_tss'),
      description: t.value('score_desc_avg_tss')
    }
  }))

  const visibleScoreOptions = computed(() => {
    const options = {} as any
    const visibleScores = settings.value.visibleScores || defaultSettings.visibleScores

    for (const [key, config] of Object.entries(allScoreConfigs.value)) {
      if (key === 'nutritionCompliance' && !nutritionEnabled.value) continue
      if (visibleScores[key as keyof typeof visibleScores] !== false) {
        options[key] = config
      }
    }
    return options
  })

  // Helper to get score color
  function getScoreColor(
    key: string,
    value: number | null
  ): 'error' | 'warning' | 'success' | 'neutral' {
    if (key === 'tsb') {
      if (value === null) return 'neutral'
      if (value >= 5) return 'success'
      if (value < -30) return 'error'
      if (value < -10) return 'warning'
      return 'neutral'
    }

    // Performance scores use standard badge color
    if (
      ['currentFitness', 'recoveryCapacity', 'nutritionCompliance', 'trainingConsistency'].includes(
        key
      )
    ) {
      return getScoreBadgeColor(value)
    }

    return 'neutral'
  }

  // Helper to format score date
  function formatScoreDate(date: string | Date): string {
    const scoreDate = new Date(date)
    // Calendar days: the time of the update does not make it a day younger
    const diffDays = calendarDaysBetween(formatUserDate(scoreDate, timezone.value), dayKey.value)

    if (diffDays === 0) return t.value('navigation_search_nutrition_today').toLowerCase()
    if (diffDays === 1) return t.value('navigation_search_nutrition_yesterday').toLowerCase()
    if (diffDays > 1 && diffDays < 7)
      return t.value('athlete_profile_days_ago', { count: diffDays })
    return formatDate(scoreDate, 'MMM d')
  }

  // Get current value for a key
  function getCurrentValue(key: string) {
    if (key === 'ctl') return pmcSummary.value?.currentCTL
    if (key === 'atl') return pmcSummary.value?.currentATL
    if (key === 'tsb') return pmcSummary.value?.currentTSB
    if (key === 'avgTss') return pmcSummary.value?.avgTSS
    return (profileScores.value as any)?.[key]
  }

  function formatScoreValue(key: string) {
    const digits = ['ctl', 'tsb'].includes(key) ? 1 : 0
    const value = getCurrentValue(key)
    return formatNumber(value, digits)
  }

  // Get history for a key
  function getHistory(key: string) {
    if (key === 'ctl') return pmcHistory.value.slice(0, -1).map((h: any) => h.ctl)
    if (key === 'atl') return pmcHistory.value.slice(0, -1).map((h: any) => h.atl)
    if (key === 'tsb') return pmcHistory.value.slice(0, -1).map((h: any) => h.tsb)
    // The value shown is per workout, so each earlier workout counts once here too.
    if (key === 'avgTss') {
      return pmcHistory.value
        .slice(0, -1)
        .flatMap((h: any) => Array(h.workoutCount ?? 0).fill(h.tss / h.workoutCount))
    }

    return scoresHistory.value
      .slice(0, -1)
      .map((h: any) => h[key])
      .filter((v: any) => v != null)
  }

  // Function to open score detail modal
  function openScoreModal(scoreType: string) {
    if (['ctl', 'atl', 'tsb', 'avgTss'].includes(scoreType)) {
      emit('open-training-load')
      return
    }

    if (!profileScores.value) return

    const scoreConfig = {
      currentFitness: {
        title: t.value('score_label_fitness'),
        score: profileScores.value.currentFitness,
        explanation: profileScores.value.currentFitnessExplanation,
        analysisData: profileScores.value.currentFitnessExplanationJson,
        color: 'blue' as const
      },
      recoveryCapacity: {
        title: t.value('score_label_recovery'),
        score: profileScores.value.recoveryCapacity,
        explanation: profileScores.value.recoveryCapacityExplanation,
        analysisData: profileScores.value.recoveryCapacityExplanationJson,
        color: 'green' as const
      },
      nutritionCompliance: {
        title: t.value('score_label_nutrition'),
        score: profileScores.value.nutritionCompliance,
        explanation: profileScores.value.nutritionComplianceExplanation,
        analysisData: profileScores.value.nutritionComplianceExplanationJson,
        color: 'purple' as const
      },
      trainingConsistency: {
        title: t.value('score_label_consistency'),
        score: profileScores.value.trainingConsistency,
        explanation: profileScores.value.trainingConsistencyExplanation,
        analysisData: profileScores.value.trainingConsistencyExplanationJson,
        color: 'orange' as const
      }
    } as any

    const config = scoreConfig[scoreType]

    emit('open-score-modal', {
      title: config.title,
      score: config.score ?? null,
      explanation: config.analysisData ? null : (config.explanation ?? null),
      analysisData: config.analysisData || undefined,
      color: config.color
    })
  }
</script>
