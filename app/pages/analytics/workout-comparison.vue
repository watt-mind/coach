<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'

  import { useTranslate } from '@tolgee/vue'
  import {
    WORKOUT_COMPARISON_CATEGORIES,
    WORKOUT_COMPARISON_PRESETS,
    findWorkoutComparisonPresetById,
    type WorkoutComparisonCategory,
    type WorkoutComparisonPreset
  } from '~/utils/workout-comparison-presets'

  const { activityTypeLabel } = useEnumLabel()

  const { t } = useTranslate('analytics')
  const { presetText, categoryText } = usePresetText()
  const { t: tc } = useTranslate('common')
  const { distanceText } = useDistanceUnits()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('comparison_meta_title'),
      meta: [{ name: 'description', content: t.value('comparison_meta_description') }]
    }))
  )

  const comparisonStore = useWorkoutComparisonStore()
  const route = useRoute()
  const router = useRouter()
  const toast = useToast()

  const { data: dashboards, refresh: refreshDashboards } = await useFetch(
    '/api/analytics/dashboards'
  )

  const leftRailTab = ref<'selected' | 'workouts' | 'library'>('selected')
  const workoutSearch = ref('')
  const librarySearch = ref('')
  const activeCategory = ref<'all' | WorkoutComparisonCategory>('all')
  const athleteFilter = ref('all')
  const workoutTypeFilter = ref('all')
  const workoutSourceFilter = ref('all')
  const startDateFilter = ref('')
  const endDateFilter = ref('')
  const showAdvanced = ref(false)
  const saving = ref(false)

  const summaryChartType = ref<'bar' | 'scatter' | 'line'>('bar')
  const sortMode = ref<'selected_order' | 'chronological' | 'metric_desc'>('selected_order')
  const primaryMetric = ref('trainingLoad')
  const secondaryMetric = ref('tss')
  const streamField = ref<'watts' | 'heartrate' | 'cadence' | 'velocity' | 'altitude' | 'grade'>(
    'watts'
  )
  const streamAlignment = ref<'elapsed_time' | 'distance' | 'percent_complete'>('elapsed_time')
  const intervalField = ref<'avgPower' | 'avgHr' | 'duration' | 'distance'>('avgPower')

  const metricOptions = computed(() => [
    { label: t.value('metric_training_load'), value: 'trainingLoad' },
    { label: 'TSS', value: 'tss' },
    { label: t.value('duration'), value: 'durationSec' },
    { label: t.value('elapsed_time'), value: 'elapsedTimeSec' },
    { label: t.value('distance'), value: 'distanceMeters' },
    { label: t.value('average_power'), value: 'averageWatts' },
    { label: t.value('normalized_power'), value: 'normalizedPower' },
    { label: t.value('average_hr'), value: 'averageHr' },
    { label: t.value('metric_intensity'), value: 'intensity' },
    { label: t.value('metric_calories'), value: 'calories' },
    { label: t.value('metric_efficiency_factor'), value: 'efficiencyFactor' },
    { label: t.value('metric_decoupling'), value: 'decoupling' },
    { label: t.value('metric_power_hr_ratio'), value: 'powerHrRatio' },
    { label: t.value('metric_kilojoules'), value: 'kilojoules' },
    { label: 'TRIMP', value: 'trimp' },
    { label: t.value('metric_hr_load'), value: 'hrLoad' },
    { label: t.value('metric_work_above_ftp'), value: 'workAboveFtp' }
  ])

  const workoutMetricUnits: Record<string, string> = {
    trainingLoad: 'load',
    tss: 'tss',
    durationSec: 'duration',
    elapsedTimeSec: 'duration',
    distanceMeters: 'm',
    averageWatts: 'W',
    normalizedPower: 'W',
    averageHr: 'bpm',
    intensity: '',
    calories: 'kcal',
    efficiencyFactor: '',
    decoupling: '%',
    powerHrRatio: '',
    kilojoules: 'kJ',
    trimp: 'load',
    hrLoad: 'load',
    workAboveFtp: 'kJ'
  }

  const streamFieldUnits: Record<string, string> = {
    watts: 'W',
    heartrate: 'bpm',
    cadence: 'rpm',
    velocity: 'km/h',
    altitude: 'm',
    grade: '%'
  }

  const streamAlignmentUnits: Record<string, string> = {
    elapsed_time: 'duration',
    distance: 'm',
    percent_complete: '%'
  }

  const intervalFieldUnits: Record<string, string> = {
    avgPower: 'W',
    avgHr: 'bpm',
    duration: 'duration',
    distance: 'm'
  }

  const selectedPreset = ref<WorkoutComparisonPreset>(
    findWorkoutComparisonPresetById((route.query.preset as string) || '') ||
      WORKOUT_COMPARISON_PRESETS[0]!
  )

  function applyPreset(preset: WorkoutComparisonPreset) {
    selectedPreset.value = preset

    if (preset.mode === 'summary' && preset.summary) {
      summaryChartType.value = preset.summary.chartType
      sortMode.value = preset.summary.sortMode
      primaryMetric.value = preset.summary.primaryMetric
      secondaryMetric.value = preset.summary.secondaryMetric || preset.summary.primaryMetric
    }

    if (preset.mode === 'stream' && preset.stream) {
      streamField.value = preset.stream.field
      streamAlignment.value = preset.stream.alignment
    }

    if (preset.mode === 'interval' && preset.interval) {
      intervalField.value = preset.interval.field
    }
  }

  watch(
    () => route.query.ids,
    (value) => {
      if (typeof value !== 'string') return

      const ids = value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)

      if (ids.length >= 2) {
        comparisonStore.setWorkoutIds(ids)
      }
    },
    { immediate: true }
  )

  watch(
    () => route.query.mode,
    (value) => {
      if (typeof route.query.preset === 'string') return
      if (value !== 'summary' && value !== 'stream' && value !== 'interval') return

      const fallbackPreset =
        WORKOUT_COMPARISON_PRESETS.find((preset) => preset.mode === value) ||
        WORKOUT_COMPARISON_PRESETS[0]

      if (fallbackPreset) {
        applyPreset(fallbackPreset)
      }
    },
    { immediate: true }
  )

  watch(
    () => route.query.preset,
    (value) => {
      if (typeof value !== 'string') return
      const preset = findWorkoutComparisonPresetById(value)
      if (preset) {
        applyPreset(preset)
      }
    },
    { immediate: true }
  )

  const workoutIds = computed(() => comparisonStore.selectedWorkoutIds)

  watch(
    [selectedPreset, workoutIds],
    ([preset, ids]) => {
      const nextQuery = {
        ...route.query,
        preset: preset.id,
        mode: preset.mode,
        ids: ids.length > 0 ? ids.join(',') : undefined
      }

      const currentIds = typeof route.query.ids === 'string' ? route.query.ids : undefined
      if (
        route.query.preset === nextQuery.preset &&
        route.query.mode === nextQuery.mode &&
        currentIds === nextQuery.ids
      ) {
        return
      }

      router.replace({ query: nextQuery })
    },
    { deep: false }
  )

  const workoutBrowserBody = computed(() => ({
    search: workoutSearch.value || undefined,
    athleteIds: athleteFilter.value !== 'all' ? [athleteFilter.value] : undefined,
    type: workoutTypeFilter.value !== 'all' ? workoutTypeFilter.value : undefined,
    source: workoutSourceFilter.value !== 'all' ? workoutSourceFilter.value : undefined,
    startDate: startDateFilter.value || undefined,
    endDate: endDateFilter.value || undefined,
    limit: 80
  }))

  const { data: browserData, pending: loadingBrowser } = await useFetch(
    '/api/analytics/workout-comparison/browse',
    {
      method: 'POST',
      body: workoutBrowserBody,
      watch: [workoutBrowserBody]
    }
  )

  const {
    data: selectedWorkoutsData,
    status: selectedWorkoutsStatus,
    pending: loadingSelectedWorkouts,
    error: selectedWorkoutsError,
    refresh: refreshSelectedWorkouts
  } = await useFetch('/api/analytics/workout-comparison/workouts', {
    method: 'POST',
    body: computed(() => ({
      workoutIds: workoutIds.value
    }))
  })

  const selectedWorkoutDetails = computed(() =>
    Array.isArray(selectedWorkoutsData.value) ? (selectedWorkoutsData.value as any[]) : []
  )

  // While a new selection loads, the data still belongs to the previous one. Once it has loaded,
  // workouts missing from it no longer exist and leave the basket.
  watch(
    [selectedWorkoutsData, selectedWorkoutsStatus],
    ([workouts, status]) => {
      if (status !== 'success' || !Array.isArray(workouts)) return

      comparisonStore.replaceWorkouts(
        workouts.map((workout: any) => ({
          id: workout.id,
          title: workout.title,
          type: workout.type,
          date: workout.date,
          athleteName: workout.athleteName
        }))
      )
    },
    { immediate: true }
  )

  const athleteOptions = computed(() => {
    const athletes = (browserData.value as any)?.athletes || []

    return [
      { label: t.value('all_athletes'), value: 'all' },
      ...athletes.map((athlete: any) => ({
        label: athlete.name,
        value: athlete.id
      }))
    ]
  })

  const workoutTypeOptions = computed(() => {
    const workouts = ((browserData.value as any)?.workouts || []) as any[]
    const types = Array.from(new Set(workouts.map((workout) => workout.type).filter(Boolean)))

    return [
      { label: t.value('all_workout_types'), value: 'all' },
      ...types.map((type) => ({
        label: type,
        value: type
      }))
    ]
  })

  const workoutSourceOptions = computed(() => {
    const workouts = ((browserData.value as any)?.workouts || []) as any[]
    const sources = Array.from(new Set(workouts.map((workout) => workout.source).filter(Boolean)))

    return [
      { label: t.value('all_sources'), value: 'all' },
      ...sources.map((source) => ({
        label: source,
        value: source
      }))
    ]
  })

  const browserWorkouts = computed(() => ((browserData.value as any)?.workouts || []) as any[])
  const selectedWorkouts = computed(() => comparisonStore.selectedWorkouts)
  const canFindSimilar = computed(() => selectedWorkoutDetails.value.length > 0)
  const selectedWorkoutIdsSet = computed(() => new Set(workoutIds.value))

  const similarityReference = computed(() => {
    if (!selectedWorkoutDetails.value.length) return null

    const durations = selectedWorkoutDetails.value
      .map((workout) => Number(workout.durationSec || 0))
      .filter((value) => value > 0)
    const distances = selectedWorkoutDetails.value
      .map((workout) => Number(workout.distanceMeters || 0))
      .filter((value) => value > 0)
    const loads = selectedWorkoutDetails.value
      .map((workout) => Number(workout.trainingLoad || workout.tss || 0))
      .filter((value) => value > 0)

    const average = (values: number[]) =>
      values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

    const typeCounts = new Map<string, number>()
    const sourceCounts = new Map<string, number>()

    selectedWorkoutDetails.value.forEach((workout) => {
      if (workout.type) typeCounts.set(workout.type, (typeCounts.get(workout.type) || 0) + 1)
      if (workout.source)
        sourceCounts.set(workout.source, (sourceCounts.get(workout.source) || 0) + 1)
    })

    const topKey = (entries: Map<string, number>) =>
      Array.from(entries.entries()).sort((left, right) => right[1] - left[1])[0]?.[0] || null

    return {
      duration: average(durations),
      distance: average(distances),
      load: average(loads),
      type: topKey(typeCounts),
      source: topKey(sourceCounts)
    }
  })

  const filteredPresets = computed(() => {
    const search = librarySearch.value.trim().toLowerCase()

    return WORKOUT_COMPARISON_PRESETS.filter((preset) => {
      const matchesCategory =
        activeCategory.value === 'all' || preset.category === activeCategory.value
      if (!matchesCategory) return false
      if (!search) return true

      return [
        preset.name,
        preset.description,
        presetText(preset.name),
        presetText(preset.description),
        preset.category,
        preset.mode
      ].some((value) =>
        String(value || '')
          .toLowerCase()
          .includes(search)
      )
    })
  })

  const groupedPresets = computed(() =>
    WORKOUT_COMPARISON_CATEGORIES.map((category) => ({
      ...category,
      presets: filteredPresets.value.filter((preset) => preset.category === category.value)
    })).filter((category) => category.presets.length > 0)
  )

  const selectedCategoryLabel = computed(() => {
    const category = WORKOUT_COMPARISON_CATEGORIES.find(
      (entry) => entry.value === selectedPreset.value.category
    )
    return category ? categoryText(category) : t.value('comparison')
  })

  const selectedModeLabel = computed(() => {
    if (selectedPreset.value.mode === 'stream') return t.value('mode_streams')
    if (selectedPreset.value.mode === 'interval') return t.value('mode_intervals')
    return t.value('mode_summary')
  })

  const selectedWorkoutCountLabel = computed(() => {
    return t.value('comparison_workout_count', { count: workoutIds.value.length })
  })

  const selectedWorkoutSourceLabel = computed(() => presetText(selectedPreset.value.sourceLabel))

  function isWorkoutSelected(workoutId: string) {
    return comparisonStore.isSelected(workoutId)
  }

  function toggleWorkout(workout: any) {
    comparisonStore.toggleWorkout({
      id: workout.id,
      title: workout.title,
      type: workout.type || null,
      date: workout.date || null,
      athleteName: workout.user?.name || workout.user?.email || 'Athlete'
    })
  }

  function resetWorkoutFilters() {
    athleteFilter.value = 'all'
    workoutTypeFilter.value = 'all'
    workoutSourceFilter.value = 'all'
    startDateFilter.value = ''
    endDateFilter.value = ''
    workoutSearch.value = ''
  }

  const { formatDate } = useFormat()

  function formatDateLabel(date: string | Date | null | undefined) {
    if (!date) return ''
    return formatDate(date, 'MMM d, yyyy')
  }

  function formatDuration(seconds: number | null | undefined) {
    if (!seconds) return '—'
    if (seconds >= 3600) return `${(seconds / 3600).toFixed(1)} h`
    return `${Math.round(seconds / 60)} min`
  }

  function formatDistance(meters: number | null | undefined) {
    if (!meters) return '—'
    return distanceText(meters)
  }

  function formatLoad(value: number | null | undefined, suffix?: string) {
    if (value === null || value === undefined) return '—'
    const rounded = Math.round(value)
    return suffix ? `${rounded} ${suffix}` : t.value('load_value', { value: rounded })
  }

  function workoutTypeIcon(type: string | null | undefined) {
    const normalized = String(type || '')
      .toLowerCase()
      .trim()

    if (
      normalized.includes('ride') ||
      normalized.includes('bike') ||
      normalized.includes('cycling')
    ) {
      return 'i-ph-person-simple-bike-bold'
    }

    if (normalized.includes('run')) return 'i-ph-person-bold'
    if (normalized.includes('swim')) return 'i-ph-waves-bold'
    if (
      normalized.includes('strength') ||
      normalized.includes('gym') ||
      normalized.includes('lift')
    ) {
      return 'i-ph-barbell-bold'
    }

    if (normalized.includes('walk') || normalized.includes('hike')) return 'i-ph-footprints-bold'

    return 'i-ph-pulse-bold'
  }

  function formatAlignmentLabel(value: string) {
    if (value === 'elapsed_time') return t.value('elapsed_time')
    if (value === 'distance') return t.value('distance')
    if (value === 'percent_complete') return t.value('percent_complete')
    return value
  }

  function applySimilarWorkoutFilters() {
    if (!selectedWorkoutDetails.value.length) return

    const anchor = selectedWorkoutDetails.value[0]
    const allTypesSame = selectedWorkoutDetails.value.every(
      (workout) => workout.type && workout.type === anchor.type
    )
    const allSourcesSame = selectedWorkoutDetails.value.every(
      (workout) => workout.source && workout.source === anchor.source
    )
    const allAthletesSame = selectedWorkoutDetails.value.every(
      (workout) => workout.userId && workout.userId === anchor.userId
    )

    if (allTypesSame && anchor.type) workoutTypeFilter.value = anchor.type
    if (allSourcesSame && anchor.source) workoutSourceFilter.value = anchor.source
    if (allAthletesSame && anchor.userId) athleteFilter.value = anchor.userId

    leftRailTab.value = 'workouts'
    toast.add({
      title: t.value('comparison_toast_similar'),
      description: t.value('comparison_toast_similar_description'),
      color: 'success'
    })
  }

  function computeSimilarityScore(workout: any) {
    if (!similarityReference.value || selectedWorkoutIdsSet.value.has(workout.id)) return null

    let score = 0
    let weight = 0

    const relativeScore = (candidate: number | null | undefined, target: number | null) => {
      if (!candidate || !target || target <= 0) return null
      const diffRatio = Math.abs(candidate - target) / target
      return Math.max(0, 1 - diffRatio)
    }

    const durationScore = relativeScore(
      Number(workout.durationSec || 0),
      similarityReference.value.duration
    )
    if (durationScore !== null) {
      score += durationScore * 0.3
      weight += 0.3
    }

    const distanceScore = relativeScore(
      Number(workout.distanceMeters || 0),
      similarityReference.value.distance
    )
    if (distanceScore !== null) {
      score += distanceScore * 0.25
      weight += 0.25
    }

    const loadScore = relativeScore(
      Number(workout.trainingLoad || workout.tss || 0),
      similarityReference.value.load
    )
    if (loadScore !== null) {
      score += loadScore * 0.25
      weight += 0.25
    }

    if (similarityReference.value.type) {
      score += workout.type === similarityReference.value.type ? 0.15 : 0
      weight += 0.15
    }

    if (similarityReference.value.source) {
      score += workout.source === similarityReference.value.source ? 0.05 : 0
      weight += 0.05
    }

    if (!weight) return null
    return Math.round((score / weight) * 100)
  }

  function presetIcon(preset: WorkoutComparisonPreset) {
    if (preset.visualType === 'scatter') return 'i-ph-chart-scatter-bold'
    if (preset.mode === 'stream') return 'i-ph-waveform-bold'
    if (preset.mode === 'interval') return 'i-ph-arrows-split-bold'
    return preset.visualType === 'bar' ? 'i-ph-chart-bar-bold' : 'i-ph-chart-line-up-bold'
  }

  const summaryMetrics = computed(() => {
    if (selectedPreset.value.mode !== 'summary') return []

    if (summaryChartType.value === 'scatter') {
      return [
        { field: primaryMetric.value, aggregation: 'avg' as const },
        { field: secondaryMetric.value, aggregation: 'avg' as const }
      ]
    }

    if (secondaryMetric.value && secondaryMetric.value !== primaryMetric.value) {
      return [
        { field: primaryMetric.value, aggregation: 'avg' as const },
        { field: secondaryMetric.value, aggregation: 'avg' as const }
      ]
    }

    return [{ field: primaryMetric.value, aggregation: 'avg' as const }]
  })

  const previewConfig = computed(() => {
    const base = {
      name: selectedPreset.value.name,
      comparisonPresetId: selectedPreset.value.id,
      comparisonPresetCategory: selectedPreset.value.category,
      scope: { target: 'self' as const },
      timeRange: { type: 'rolling', value: '180d' },
      comparison: {
        type: 'workouts' as const,
        mode: selectedPreset.value.mode,
        workoutIds: workoutIds.value
      }
    }

    if (selectedPreset.value.mode === 'summary') {
      return {
        ...base,
        visualType: summaryChartType.value,
        source: 'workouts' as const,
        grouping: 'weekly' as const,
        xAxis: {
          type: 'entity_label' as const,
          sort: sortMode.value,
          sortMetricField: primaryMetric.value
        },
        units:
          summaryChartType.value === 'scatter'
            ? {
                x: workoutMetricUnits[primaryMetric.value] || '',
                y: workoutMetricUnits[secondaryMetric.value] || '',
                datasets: summaryMetrics.value.map(
                  (metric) => workoutMetricUnits[metric.field] || ''
                )
              }
            : {
                y: workoutMetricUnits[primaryMetric.value] || '',
                y1:
                  secondaryMetric.value && secondaryMetric.value !== primaryMetric.value
                    ? workoutMetricUnits[secondaryMetric.value] || ''
                    : '',
                datasets: summaryMetrics.value.map(
                  (metric) => workoutMetricUnits[metric.field] || ''
                )
              },
        metrics: summaryMetrics.value
      }
    }

    if (selectedPreset.value.mode === 'stream') {
      return {
        ...base,
        visualType: 'scatter',
        endpoint: '/api/analytics/workout-comparison/streams',
        comparison: {
          ...base.comparison,
          field: streamField.value,
          alignment: streamAlignment.value
        },
        units: {
          x: streamAlignmentUnits[streamAlignment.value] || '',
          y: streamFieldUnits[streamField.value] || '',
          datasets: [streamFieldUnits[streamField.value] || '']
        },
        metrics: []
      }
    }

    return {
      ...base,
      visualType: 'line',
      endpoint: '/api/analytics/workout-comparison/intervals',
      comparison: {
        ...base.comparison,
        field: intervalField.value,
        alignment: 'lap_index'
      },
      units: {
        y: intervalFieldUnits[intervalField.value] || '',
        datasets: [intervalFieldUnits[intervalField.value] || '']
      },
      metrics: []
    }
  })

  async function pinToDashboard() {
    if (workoutIds.value.length < 2) {
      toast.add({ title: t.value('comparison_toast_select_two'), color: 'warning' })
      leftRailTab.value = 'selected'
      return
    }

    saving.value = true

    try {
      await refreshDashboards()

      let dashboard = dashboards.value?.[0] as any
      if (!dashboard) {
        dashboard = await $fetch<any, string & {}>('/api/analytics/dashboards', {
          method: 'POST',
          body: {
            name: t.value('default_dashboard_name'),
            layout: [],
            scope: { target: 'self' }
          }
        })
        await refreshDashboards()
      }

      const layout = [...((dashboard?.layout as any[]) || []).filter(Boolean)]
      layout.push({
        ...previewConfig.value,
        instanceId: crypto.randomUUID(),
        scopeMode: 'override',
        timeRangeMode: 'override'
      })

      await $fetch<any, string & {}>('/api/analytics/dashboards', {
        method: 'POST',
        body: {
          id: dashboard.id,
          name: dashboard.name,
          layout,
          scope: dashboard.scope || { target: 'self' }
        }
      })

      toast.add({ title: t.value('comparison_toast_pinned'), color: 'success' })
    } catch (error) {
      console.error(error)
      toast.add({ title: t.value('comparison_toast_pin_failed'), color: 'error' })
    } finally {
      saving.value = false
    }
  }
</script>

<template>
  <UDashboardPanel id="analytics-workout-comparison" :ui="{ body: 'p-0 sm:p-0 lg:p-0' }">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #title>{{ t('workout_comparison') }}</template>
        <template #right>
          <div class="flex items-center gap-2">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-arrow-left-bold"
              size="sm"
              class="font-semibold"
              to="/analytics"
              :aria-label="t('back_to_analytics')"
              :title="t('back_to_analytics')"
            >
              <span class="hidden min-[1800px]:inline">{{ t('back_to_analytics') }}</span>
            </UButton>
            <UButton
              color="primary"
              variant="solid"
              icon="i-ph-push-pin-bold"
              size="sm"
              class="font-semibold"
              :loading="saving"
              :disabled="workoutIds.length < 2"
              @click="
                () => {
                  void pinToDashboard()
                }
              "
            >
              {{ t('pin_to_dashboard') }}
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex h-full min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <aside
          class="w-full shrink-0 border-b border-default bg-default lg:h-auto lg:w-[25rem] lg:border-r lg:border-b-0"
        >
          <div class="flex h-full max-h-[60dvh] flex-col gap-4 p-4 lg:max-h-none">
            <div
              class="inline-flex w-full items-center rounded-xl border border-default bg-muted p-1"
            >
              <UButton
                size="sm"
                color="neutral"
                :variant="leftRailTab === 'selected' ? 'outline' : 'ghost'"
                :aria-pressed="leftRailTab === 'selected'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'selected'
                  }
                "
              >
                {{ t('selected') }}
              </UButton>
              <UButton
                size="sm"
                color="neutral"
                :variant="leftRailTab === 'workouts' ? 'outline' : 'ghost'"
                :aria-pressed="leftRailTab === 'workouts'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'workouts'
                  }
                "
              >
                {{ t('workouts') }}
              </UButton>
              <UButton
                size="sm"
                color="neutral"
                :variant="leftRailTab === 'library' ? 'outline' : 'ghost'"
                :aria-pressed="leftRailTab === 'library'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'library'
                  }
                "
              >
                {{ t('library') }}
              </UButton>
            </div>

            <div v-if="leftRailTab === 'selected'" class="flex min-h-0 flex-1 flex-col gap-4">
              <div class="space-y-1">
                <div class="text-xs font-medium text-muted">
                  {{ t('comparison_selected_workouts') }}
                </div>
              </div>

              <div class="space-y-2">
                <div v-if="loadingSelectedWorkouts && workoutIds.length > 0" class="space-y-2">
                  <USkeleton v-for="i in 2" :key="i" class="h-16 rounded-xl" />
                </div>

                <UAlert
                  v-else-if="selectedWorkoutsError && workoutIds.length > 0"
                  color="error"
                  variant="soft"
                  icon="i-ph-warning-circle-bold"
                  :title="t('comparison_selected_failed')"
                  :description="t('comparison_selected_failed_description')"
                >
                  <template #actions>
                    <UButton
                      color="error"
                      variant="soft"
                      size="xs"
                      icon="i-ph-arrows-clockwise-bold"
                      @click="
                        () => {
                          void refreshSelectedWorkouts()
                        }
                      "
                    >
                      {{ tc('retry') }}
                    </UButton>
                  </template>
                </UAlert>

                <div
                  v-else-if="selectedWorkouts.length === 0"
                  class="rounded-xl border border-dashed border-default bg-default p-4 text-sm text-muted"
                >
                  {{ t('comparison_basket_empty') }}
                </div>

                <div v-else class="space-y-2">
                  <div
                    v-for="workout in selectedWorkoutDetails"
                    :key="workout.id"
                    class="flex items-start justify-between gap-3 rounded-xl bg-muted p-3"
                  >
                    <div
                      class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-default"
                    >
                      <UIcon :name="workoutTypeIcon(workout.type)" class="h-4 w-4 text-primary" />
                    </div>
                    <div class="min-w-0 flex-1 space-y-2">
                      <div class="truncate font-semibold text-highlighted">{{ workout.title }}</div>
                      <div class="truncate text-xs text-muted">
                        {{ workout.athleteName || t('athlete') }} ·
                        {{ formatDateLabel(workout.date) }}
                      </div>
                      <div class="flex flex-wrap gap-2 text-2xs text-muted">
                        <span>{{ activityTypeLabel(workout.type) || t('workout') }}</span>
                        <span>{{ formatDuration(workout.durationSec) }}</span>
                        <span>{{ formatDistance(workout.distanceMeters) }}</span>
                        <span>{{ formatLoad(workout.tss, 'TSS') }}</span>
                        <span>{{ formatLoad(workout.trainingLoad) }}</span>
                      </div>
                    </div>
                    <UButton
                      :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      icon="i-ph-x-bold"
                      @click="
                        () => {
                          void comparisonStore.removeWorkout(workout.id)
                        }
                      "
                    />
                  </div>

                  <UButton
                    color="neutral"
                    variant="outline"
                    size="sm"
                    icon="i-ph-plus-bold"
                    class="w-full font-semibold"
                    @click="
                      () => {
                        leftRailTab = 'workouts'
                      }
                    "
                  >
                    {{ t('comparison_add_workouts') }}
                  </UButton>
                </div>
              </div>
            </div>

            <div v-else-if="leftRailTab === 'workouts'" class="flex min-h-0 flex-1 flex-col gap-4">
              <div class="space-y-2">
                <div class="text-xs font-medium text-muted">
                  {{ t('workout_browser') }}
                </div>
                <div class="flex items-center gap-2">
                  <UInput
                    v-model="workoutSearch"
                    icon="i-ph-magnifying-glass-bold"
                    :placeholder="t('comparison_search_workouts')"
                    :aria-label="t('comparison_search_workouts')"
                    size="sm"
                    class="flex-1"
                  />
                  <UButton
                    v-if="canFindSimilar"
                    color="neutral"
                    variant="outline"
                    size="sm"
                    icon="i-ph-sparkle-bold"
                    class="shrink-0 font-semibold"
                    @click="
                      () => {
                        void applySimilarWorkoutFilters()
                      }
                    "
                  >
                    {{ t('comparison_find_similar') }}
                  </UButton>
                </div>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <USelectMenu
                  v-model="athleteFilter"
                  :aria-label="t('athlete')"
                  value-key="value"
                  :items="athleteOptions"
                  size="sm"
                  class="w-full"
                />
                <USelectMenu
                  v-model="workoutTypeFilter"
                  :aria-label="$t({ key: 'workout_type', ns: 'a11y' })"
                  value-key="value"
                  :items="workoutTypeOptions"
                  size="sm"
                  class="w-full"
                />
                <USelectMenu
                  v-model="workoutSourceFilter"
                  :aria-label="$t({ key: 'data_source', ns: 'a11y' })"
                  value-key="value"
                  :items="workoutSourceOptions"
                  size="sm"
                  class="w-full"
                />
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="font-semibold"
                  @click="
                    () => {
                      void resetWorkoutFilters()
                    }
                  "
                >
                  {{ t('reset') }}
                </UButton>
                <UInput
                  v-model="startDateFilter"
                  :aria-label="$t({ key: 'start_date', ns: 'a11y' })"
                  type="date"
                  size="sm"
                  class="w-full"
                />
                <UInput
                  v-model="endDateFilter"
                  :aria-label="$t({ key: 'end_date', ns: 'a11y' })"
                  type="date"
                  size="sm"
                  class="w-full"
                />
              </div>

              <div class="min-h-0 flex-1 overflow-y-auto pr-1">
                <div v-if="loadingBrowser" class="space-y-2">
                  <USkeleton v-for="i in 4" :key="i" class="h-20 rounded-xl" />
                </div>

                <div
                  v-else-if="browserWorkouts.length === 0"
                  class="rounded-xl border border-dashed border-default bg-default p-4 text-sm text-muted"
                >
                  {{ t('comparison_no_workouts') }}
                </div>

                <div v-else class="space-y-2">
                  <button
                    v-for="workout in browserWorkouts"
                    :key="workout.id"
                    type="button"
                    class="w-full rounded-lg p-3 text-left transition-colors"
                    :aria-pressed="isWorkoutSelected(workout.id)"
                    :class="isWorkoutSelected(workout.id) ? 'bg-primary/10' : 'hover:bg-muted'"
                    @click="
                      () => {
                        void toggleWorkout(workout)
                      }
                    "
                  >
                    <div class="flex items-start justify-between gap-3">
                      <UIcon
                        :name="workoutTypeIcon(workout.type)"
                        class="size-5 shrink-0 text-muted"
                      />
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <div class="truncate font-semibold text-highlighted">
                            {{ workout.title }}
                          </div>
                          <UBadge
                            v-if="canFindSimilar && computeSimilarityScore(workout) !== null"
                            color="neutral"
                            variant="soft"
                            size="xs"
                          >
                            {{ t('comparison_match', { score: computeSimilarityScore(workout) }) }}
                          </UBadge>
                        </div>
                        <div class="mt-1 truncate text-xs text-muted">
                          {{ workout.user?.name || workout.user?.email || t('athlete') }} ·
                          {{ formatDateLabel(workout.date) }}
                        </div>
                        <div class="mt-2 flex flex-wrap gap-2 text-2xs text-muted">
                          <span>{{ activityTypeLabel(workout.type) || t('workout') }}</span>
                          <span>{{ formatDuration(workout.durationSec) }}</span>
                          <span>{{ formatDistance(workout.distanceMeters) }}</span>
                          <span v-if="workout.trainingLoad">{{
                            t('load_value', { value: Math.round(workout.trainingLoad) })
                          }}</span>
                        </div>
                      </div>
                      <UBadge
                        :color="isWorkoutSelected(workout.id) ? 'primary' : 'neutral'"
                        :variant="isWorkoutSelected(workout.id) ? 'soft' : 'outline'"
                        size="sm"
                      >
                        {{ isWorkoutSelected(workout.id) ? t('selected') : t('add') }}
                      </UBadge>
                    </div>
                  </button>
                </div>
              </div>
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col gap-4">
              <div class="space-y-2">
                <div class="text-xs font-medium text-muted">
                  {{ t('comparison_library') }}
                </div>
                <UInput
                  v-model="librarySearch"
                  icon="i-ph-magnifying-glass-bold"
                  :placeholder="t('comparison_search_charts')"
                  :aria-label="t('comparison_search_charts')"
                  size="sm"
                />
              </div>

              <div class="flex flex-wrap gap-2">
                <UButton
                  size="xs"
                  :color="activeCategory === 'all' ? 'primary' : 'neutral'"
                  :variant="activeCategory === 'all' ? 'soft' : 'outline'"
                  :aria-pressed="activeCategory === 'all'"
                  @click="
                    () => {
                      activeCategory = 'all'
                    }
                  "
                >
                  {{ t('all') }}
                </UButton>
                <UButton
                  v-for="category in WORKOUT_COMPARISON_CATEGORIES"
                  :key="category.value"
                  size="xs"
                  :color="activeCategory === category.value ? 'primary' : 'neutral'"
                  :variant="activeCategory === category.value ? 'soft' : 'outline'"
                  :aria-pressed="activeCategory === category.value"
                  @click="
                    () => {
                      activeCategory = category.value
                    }
                  "
                >
                  {{ categoryText(category) }}
                </UButton>
              </div>

              <div class="min-h-0 flex-1 overflow-y-auto pr-1">
                <div
                  v-if="groupedPresets.length === 0"
                  class="rounded-xl border border-dashed border-default bg-default p-4 text-sm text-muted"
                >
                  {{ t('comparison_no_presets') }}
                </div>

                <div v-else class="space-y-5">
                  <div v-for="group in groupedPresets" :key="group.value" class="space-y-2">
                    <div class="text-xs font-medium capitalize text-muted">
                      {{ categoryText(group) }}
                    </div>

                    <button
                      v-for="preset in group.presets"
                      :key="preset.id"
                      type="button"
                      class="w-full rounded-lg p-4 text-left transition-colors"
                      :aria-pressed="selectedPreset.id === preset.id"
                      :class="selectedPreset.id === preset.id ? 'bg-primary/10' : 'hover:bg-muted'"
                      @click="
                        () => {
                          leftRailTab = 'library'
                          applyPreset(preset)
                        }
                      "
                    >
                      <div class="flex items-start gap-3">
                        <UIcon :name="presetIcon(preset)" class="size-5 shrink-0 text-muted" />
                        <div class="min-w-0 flex-1">
                          <div class="flex flex-wrap items-center gap-2">
                            <div class="font-semibold text-highlighted">
                              {{ presetText(preset.name) }}
                            </div>
                            <UBadge v-if="preset.flagship" color="primary" variant="soft" size="xs">
                              {{ t('flagship') }}
                            </UBadge>
                            <UBadge color="neutral" variant="outline" size="xs">
                              {{ chartTypeLabel(preset.visualType) }}
                            </UBadge>
                          </div>
                          <p class="mt-1 text-sm text-muted">
                            {{ presetText(preset.description) }}
                          </p>
                        </div>
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <section class="flex-1 bg-canvas lg:min-h-0 lg:overflow-y-auto">
          <div class="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-6">
            <div class="rounded-xl border border-default bg-default p-6">
              <div class="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                <div class="space-y-3">
                  <div class="flex flex-wrap items-center gap-2">
                    <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
                      {{ presetText(selectedPreset.name) }}
                    </h1>
                    <UBadge v-if="selectedPreset.flagship" color="primary" variant="soft">
                      {{ t('flagship') }}
                    </UBadge>
                    <UBadge color="neutral" variant="outline">
                      {{ selectedCategoryLabel }}
                    </UBadge>
                    <UBadge color="neutral" variant="outline">
                      {{ chartTypeLabel(selectedPreset.visualType) }}
                    </UBadge>
                  </div>
                  <p class="max-w-3xl text-sm leading-6 text-muted">
                    {{ presetText(selectedPreset.description) }}
                  </p>
                </div>

                <div class="flex items-center gap-2">
                  <UButton
                    color="neutral"
                    variant="outline"
                    size="sm"
                    icon="i-ph-funnel-simple-bold"
                    @click="
                      () => {
                        showAdvanced = !showAdvanced
                      }
                    "
                  >
                    {{ showAdvanced ? t('comparison_hide_advanced') : t('advanced') }}
                  </UButton>
                </div>
              </div>

              <div class="mt-4 flex flex-wrap gap-2 text-xs text-muted">
                <div class="rounded-full border border-default bg-muted px-3 py-1.5">
                  {{ t('mode') }}
                  <span class="font-semibold text-highlighted">{{ selectedModeLabel }}</span>
                </div>
                <div class="rounded-full border border-default bg-muted px-3 py-1.5">
                  {{ t('viewing') }}
                  <span class="font-semibold text-highlighted">{{
                    selectedWorkoutCountLabel
                  }}</span>
                </div>
                <div class="rounded-full border border-default bg-muted px-3 py-1.5">
                  {{ t('category') }}
                  <span class="font-semibold text-highlighted">{{ selectedCategoryLabel }}</span>
                </div>
                <div class="rounded-full border border-default bg-muted px-3 py-1.5">
                  {{ t('source') }}
                  <span class="font-semibold text-highlighted">{{
                    selectedWorkoutSourceLabel
                  }}</span>
                </div>
                <div
                  v-if="selectedPreset.mode === 'stream'"
                  class="rounded-full border border-default bg-muted px-3 py-1.5"
                >
                  {{ t('alignment_label') }}
                  <span class="font-semibold text-highlighted">{{
                    formatAlignmentLabel(streamAlignment)
                  }}</span>
                </div>
              </div>

              <div v-if="showAdvanced" class="mt-5">
                <div class="mb-3 text-xs font-medium text-muted">
                  {{ t('advanced') }}
                </div>

                <div
                  v-if="selectedPreset.mode === 'summary'"
                  class="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
                >
                  <UFormField :label="t('comparison_chart_type')">
                    <USelectMenu
                      v-model="summaryChartType"
                      value-key="value"
                      :items="[
                        { label: t('bar'), value: 'bar' },
                        { label: t('scatter'), value: 'scatter' },
                        { label: t('line'), value: 'line' }
                      ]"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="t('comparison_sort_order')">
                    <USelectMenu
                      v-model="sortMode"
                      value-key="value"
                      :items="[
                        { label: t('comparison_sort_selected'), value: 'selected_order' },
                        { label: t('comparison_sort_chronological'), value: 'chronological' },
                        { label: t('comparison_primary_metric'), value: 'metric_desc' }
                      ]"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="t('comparison_primary_metric')">
                    <USelectMenu
                      v-model="primaryMetric"
                      value-key="value"
                      :items="metricOptions"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="t('comparison_secondary_metric')">
                    <USelectMenu
                      v-model="secondaryMetric"
                      value-key="value"
                      :items="metricOptions"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <div v-else-if="selectedPreset.mode === 'stream'" class="grid gap-4 md:grid-cols-2">
                  <UFormField :label="t('comparison_stream_field')">
                    <USelectMenu
                      v-model="streamField"
                      value-key="value"
                      :items="[
                        { label: t('power'), value: 'watts' },
                        { label: t('heart_rate_sentence'), value: 'heartrate' },
                        { label: t('cadence'), value: 'cadence' },
                        { label: t('speed'), value: 'velocity' },
                        { label: t('altitude'), value: 'altitude' },
                        { label: t('grade'), value: 'grade' }
                      ]"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="t('alignment')">
                    <USelectMenu
                      v-model="streamAlignment"
                      value-key="value"
                      :items="[
                        { label: t('elapsed_time_sentence'), value: 'elapsed_time' },
                        { label: t('distance'), value: 'distance' },
                        { label: t('percent_complete_sentence'), value: 'percent_complete' }
                      ]"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <div v-else class="grid gap-4 md:grid-cols-2">
                  <UFormField :label="t('comparison_interval_metric')">
                    <USelectMenu
                      v-model="intervalField"
                      value-key="value"
                      :items="[
                        { label: t('average_power_sentence'), value: 'avgPower' },
                        { label: t('average_heart_rate_sentence'), value: 'avgHr' },
                        { label: t('duration'), value: 'duration' },
                        { label: t('distance'), value: 'distance' }
                      ]"
                      class="w-full"
                    />
                  </UFormField>
                </div>
              </div>
            </div>

            <div class="rounded-xl border border-default bg-default p-4">
              <div
                v-if="workoutIds.length < 2"
                class="flex h-[28rem] items-center justify-center text-center py-6"
              >
                <div class="max-w-md space-y-3">
                  <div
                    class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-muted"
                  >
                    <UIcon name="i-ph-git-diff-bold" class="h-8 w-8 text-muted" />
                  </div>
                  <h2 class="text-lg font-semibold text-highlighted">
                    {{ t('comparison_select_two') }}
                  </h2>
                  <p class="text-sm leading-6 text-muted">
                    {{ t('comparison_select_two_hint') }}
                  </p>
                </div>
              </div>

              <div v-else class="h-[28rem]">
                <AnalyticsBaseWidget :config="previewConfig" />
              </div>
            </div>

            <div class="rounded-xl border border-default bg-default p-6">
              <div class="text-xs font-medium text-muted">
                {{ t('why_use') }}
              </div>
              <p class="mt-3 max-w-3xl text-sm leading-7 text-muted">
                {{ selectedPreset.insightCopy }}
              </p>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>

  <ClientOnly>
    <WorkoutsWorkoutComparisonDock />
  </ClientOnly>
</template>
