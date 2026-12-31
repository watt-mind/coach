<template>
  <UCard
    :ui="{ root: 'rounded-xl', body: 'flex flex-1 flex-col' }"
    class="flex flex-col overflow-hidden"
  >
    <template #header>
      <div class="flex items-center justify-between w-full">
        <div class="flex items-center gap-2">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('monthly_comparison_header', 'Monthly Progress') }}
          </h3>
        </div>
        <div class="flex items-center gap-1">
          <UButton
            :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
            icon="i-ph-gear-six-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            class="rounded-full"
            @click="
              () => {
                isSettingsModalOpen = true
              }
            "
          />
        </div>
      </div>
    </template>

    <div v-if="pending" class="flex flex-1 flex-col gap-4">
      <USkeleton class="h-8 w-64 max-w-full" />
      <USkeleton class="min-h-[280px] w-full flex-1" />
      <USkeleton class="h-11 w-full" />
    </div>

    <div
      v-else-if="error && !data"
      class="h-[300px] flex flex-col items-center justify-center text-center p-4"
    >
      <UIcon name="i-ph-warning-bold" class="w-12 h-12 text-error mb-2" />
      <p class="text-sm text-muted">
        {{ t('monthly_comparison_error', 'Failed to load comparison data') }}
      </p>
      <UButton color="neutral" variant="ghost" size="sm" class="mt-2" @click="() => refresh()">
        {{ tc('retry', 'Retry') }}
      </UButton>
    </div>

    <div v-else class="flex flex-1 flex-col gap-4">
      <!-- Selectors above chart -->
      <div class="flex flex-wrap items-center gap-2">
        <USelectMenu
          v-model="selectedMetric"
          :aria-label="$t({ key: 'metric', ns: 'a11y' })"
          :items="metricOptions"
          value-key="value"
          label-key="label"
          class="w-28"
          size="xs"
          color="neutral"
          variant="outline"
        />

        <USelectMenu
          v-model="selectedSport"
          :aria-label="$t({ key: 'sport', ns: 'a11y' })"
          :items="sportOptions"
          value-key="value"
          label-key="label"
          class="w-32"
          size="xs"
          color="neutral"
          variant="outline"
        />

        <UTabs
          v-model="viewMode"
          :items="viewModeOptions"
          :content="false"
          size="xs"
          class="w-auto min-w-36"
        />
      </div>

      <!-- Chart Container -->
      <div class="relative min-h-[280px] w-full flex-1">
        <ClientOnly>
          <Line :data="chartData" :options="chartOptions" />
        </ClientOnly>
      </div>
    </div>

    <template v-if="data && dashboardSettings.showFooter !== false" #footer>
      <dl class="grid grid-cols-3 gap-4 border-t border-default pt-4">
        <div>
          <dt class="text-xs text-muted">{{ currentMonthName }}</dt>
          <dd class="text-base font-semibold tabular-nums text-highlighted">
            {{ formatValue(currentTotal) }}
            <span class="text-xs font-normal text-muted">{{ unitLabel }}</span>
          </dd>
        </div>
        <div>
          <dt class="text-xs text-muted">{{ lastMonthName }}</dt>
          <dd class="text-base font-semibold tabular-nums text-highlighted">
            {{ formatValue(lastMonthProgress) }}
            <span class="text-xs font-normal text-muted">{{ unitLabel }}</span>
          </dd>
        </div>
        <div>
          <dt class="text-xs text-muted">{{ t('monthly_comparison_delta') }}</dt>
          <dd v-if="percentDiff === null" class="text-base font-semibold text-muted">–</dd>
          <dd
            v-else
            class="flex items-center gap-1 text-base font-semibold tabular-nums"
            :class="percentDiff >= 0 ? 'text-success' : 'text-warning'"
          >
            <UIcon :name="diffIcon" class="size-4" />
            {{ formatNumber(Math.abs(percentDiff), 1) }}%
          </dd>
        </div>
      </dl>
    </template>

    <DashboardMonthlyComparisonSettingsModal v-model:open="isSettingsModalOpen" />
  </UCard>
</template>

<script setup lang="ts">
  import { chartColors, chartLineColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'

  import { useDebounceFn } from '@vueuse/core'

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  const { t } = useTranslate('dashboard')
  const { t: tc } = useTranslate('common')
  const { activityTypeLabel } = useEnumLabel()
  const theme = useTheme()
  const userStore = useUserStore()
  const { distanceUnit, elevationUnit } = useDistanceUnits()
  const units = computed(() => userStore.profile?.distanceUnits || 'Kilometers')

  const isSettingsModalOpen = ref(false)

  // State with persistence
  const dashboardSettings = computed(
    () => userStore.user?.dashboardSettings?.monthlyComparison || {}
  )

  const selectedMetric = ref('tss')
  const selectedSport = ref('all')
  const viewMode = ref('cumulative')
  const { trackTabFilterChange } = useAnalytics()

  // Sync refs with store data when it loads or changes
  watch(
    dashboardSettings,
    (newSettings) => {
      if (newSettings.metric && newSettings.metric !== selectedMetric.value)
        selectedMetric.value = newSettings.metric
      if (newSettings.sport && newSettings.sport !== selectedSport.value)
        selectedSport.value = newSettings.sport
      if (newSettings.viewMode && newSettings.viewMode !== viewMode.value)
        viewMode.value = newSettings.viewMode
    },
    { immediate: true }
  )

  // Auto-save preferences (debounced)
  const savePreferences = useDebounceFn(async () => {
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}
    const currentCompSettings = currentDashboardSettings.monthlyComparison || {}

    // ONLY save if something actually changed to avoid infinite loops
    if (
      currentCompSettings.metric === selectedMetric.value &&
      currentCompSettings.sport === selectedSport.value &&
      currentCompSettings.viewMode === viewMode.value
    )
      return

    await userStore.updateDashboardSettings({
      monthlyComparison: {
        ...currentCompSettings,
        metric: selectedMetric.value,
        sport: selectedSport.value,
        viewMode: viewMode.value
      }
    })
  }, 1000)

  // Watch for changes and save
  watch([selectedMetric, selectedSport, viewMode], () => {
    trackTabFilterChange('dashboard', 'monthly_metric', selectedMetric.value)
    trackTabFilterChange('dashboard', 'monthly_sport', selectedSport.value)
    trackTabFilterChange('dashboard', 'monthly_view_mode', viewMode.value)
    savePreferences()
  })

  const NON_DISTANCE_SPORTS = [
    'Gym',
    'WeightTraining',
    'Yoga',
    'Pilates',
    'HIIT',
    'CrossFit',
    'StrengthTraining',
    'FunctionalFitness',
    'CoreTraining',
    'Flexibility',
    'Meditation',
    'Other'
  ]

  const isNonDistanceSport = computed(() => NON_DISTANCE_SPORTS.includes(selectedSport.value))

  const metricOptions = computed(() => {
    const all = [
      { label: 'TSS', value: 'tss' },
      { label: t.value('monthly_comparison_metric_duration'), value: 'duration' },
      { label: t.value('monthly_comparison_metric_distance'), value: 'distance' },
      { label: t.value('monthly_comparison_metric_elevation'), value: 'elevation' },
      { label: t.value('monthly_comparison_metric_count'), value: 'count' }
    ]

    if (isNonDistanceSport.value) {
      return all.filter((m) => !['distance', 'elevation'].includes(m.value))
    }
    return all
  })

  const viewModeOptions = computed(() => [
    { label: t.value('monthly_comparison_cumulative'), value: 'cumulative' },
    { label: t.value('monthly_comparison_daily'), value: 'daily' }
  ])

  // Fetch available sports for the selector (non-blocking)
  const { data: sportsData } = (useFetch as any)('/api/workouts/sports', {
    lazy: true,
    server: false
  })

  const sportOptions = computed(() => {
    const options = [{ label: t.value('monthly_comparison_all_sports'), value: 'all' }]
    if (sportsData.value && Array.isArray(sportsData.value)) {
      sportsData.value.forEach((sport: string) => {
        options.push({ label: activityTypeLabel(sport), value: sport })
      })
    }
    return options
  })

  // Ensure selectedSport is valid if it was saved but no longer exists in history
  watch(
    sportsData,
    (newSports) => {
      if (newSports && selectedSport.value !== 'all' && !newSports.includes(selectedSport.value)) {
        selectedSport.value = 'all'
      }
    },
    { immediate: true }
  )

  // Auto-switch metric if it becomes invalid for the selected sport
  watch(selectedSport, (newSport) => {
    if (NON_DISTANCE_SPORTS.includes(newSport)) {
      if (['distance', 'elevation'].includes(selectedMetric.value)) {
        selectedMetric.value = 'duration'
      }
    }
  })

  // Data Fetching
  const fetchPage = usePageFetch()
  const { data, pending, error, refresh } = usePageData<any>(
    () => `monthly-comparison:${selectedSport.value}`,
    () => fetchPage('/api/stats/monthly-comparison', { query: { sport: selectedSport.value } })
  )

  watch(useTodayVersion(), () => refresh())

  // Computed values for display
  // The API names the months in English, so format them here.
  const { getUserLocalDate } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const monthName = (monthsAgo: number) => {
    if (!data.value) return ''
    const date = getUserLocalDate()
    date.setUTCMonth(date.getUTCMonth() - monthsAgo, 1)
    return formatLocalizedDate(date, { month: 'long', timeZone: 'UTC' })
  }
  const currentMonthName = computed(() => monthName(0))
  const lastMonthName = computed(() => monthName(1))
  const todayDay = computed(() => data.value?.todayDay || 1)

  // The API sends distance in kilometers and elevation in meters.
  const metricValue = (point?: Record<string, number>): number => {
    const value = point?.[selectedMetric.value] ?? 0
    if (selectedMetric.value === 'distance') return convertDistance(value * 1000, units.value)
    if (selectedMetric.value === 'elevation') return convertElevation(value, units.value)
    return value
  }

  const currentTotal = computed(() => {
    if (!data.value) return 0
    const currentAtToday = data.value.currentMonth.cumulative[todayDay.value]
    return metricValue(currentAtToday)
  })

  const lastMonthProgress = computed(() => {
    if (!data.value) return 0
    const lastAtToday = data.value.lastMonth.cumulative[todayDay.value]
    return metricValue(lastAtToday)
  })

  const percentDiff = computed(() => {
    // Nothing to compare with: no percentage says how much more this is.
    if (lastMonthProgress.value === 0) return null
    return ((currentTotal.value - lastMonthProgress.value) / lastMonthProgress.value) * 100
  })

  const diffIcon = computed(() => {
    return (percentDiff.value ?? 0) >= 0 ? 'i-ph-trend-up-bold' : 'i-ph-trend-down-bold'
  })

  const unitLabel = computed(() => {
    if (selectedMetric.value === 'duration') return 'h'
    if (selectedMetric.value === 'distance') return distanceUnit.value
    if (selectedMetric.value === 'elevation') return elevationUnit.value
    if (selectedMetric.value === 'count') return ''
    return 'TSS'
  })

  const formatValue = (val: number) => {
    if (val === null || val === undefined) return '0'
    // Whole numbers, except for small ones: a month with little training still needs its scale.
    return formatNumber(val, Math.abs(val) < 10 ? 1 : 0, { trimZeros: true })
  }

  // Chart Logic
  const chartData = computed(() => {
    if (!data.value) return { labels: [], datasets: [] }

    const labels = Array.from({ length: 31 }, (_, i) => (i + 1).toString())
    const isCumulative = viewMode.value === 'cumulative'
    const settings = dashboardSettings.value
    // The axis has 31 days for either month.
    const daysInMonth = data.value.currentMonth.days ?? 31

    const currentData = labels.map((day) => {
      const d = parseInt(day)
      if (d > todayDay.value) return null
      const point = isCumulative
        ? data.value.currentMonth.cumulative[d]
        : data.value.currentMonth.daily[d]
      return metricValue(point)
    })

    const lastData = labels.map((day) => {
      const d = parseInt(day)
      if (d > data.value.lastMonth.days) return null
      const point = isCumulative
        ? data.value.lastMonth.cumulative[d]
        : data.value.lastMonth.daily[d]
      return metricValue(point)
    })

    const primaryColor = theme.colors.value.primary
    const neutralColor = theme.colors.value.chartText
    const tension = settings.smooth !== false ? 0.4 : 0

    const datasets: any[] = [
      {
        label: currentMonthName.value,
        data: currentData,
        borderColor: primaryColor,
        backgroundColor: `${primaryColor}15`,
        fill: isCumulative,
        tension,
        borderWidth: 2,
        pointRadius: (ctx: any) => (ctx.dataIndex + 1 === todayDay.value ? 5 : 0),
        pointHoverRadius: 6,
        pointBackgroundColor: primaryColor,
        pointBorderColor: '#fff',
        pointBorderWidth: 2,
        spanGaps: false,
        zIndex: 10
      }
    ]

    // 1. Projection Logic
    if (settings.showProjection && isCumulative && todayDay.value > 0) {
      const avgRate = currentTotal.value / todayDay.value
      const projectionData = labels.map((day) => {
        const d = parseInt(day)
        if (d < todayDay.value || d > daysInMonth) return null
        return currentTotal.value + avgRate * (d - todayDay.value)
      })

      datasets.push({
        label: t.value('monthly_comparison_projected'),
        data: projectionData,
        borderColor: primaryColor,
        borderWidth: 2,
        borderDash: [3, 3],
        pointRadius: 0,
        fill: false,
        tension,
        spanGaps: true
      })
    }

    // 2. Comparison Logic
    if (settings.showComparison !== false) {
      datasets.push({
        label: lastMonthName.value,
        data: lastData,
        borderColor: theme.colors.value.chartMuted,
        backgroundColor: 'transparent',
        fill: false,
        tension,
        borderWidth: 2,
        borderDash: [4, 4],
        pointRadius: 0,
        pointHoverRadius: 4,
        pointBackgroundColor: neutralColor,
        spanGaps: true,
        opacity: 0.5
      })
    }

    // 3. Planned Training Logic
    if (settings.showPlanned) {
      const plannedData = labels.map((day) => {
        const d = parseInt(day)
        if (d > daysInMonth) return null
        const point = isCumulative
          ? data.value.currentMonth.plannedCumulative[d]
          : data.value.currentMonth.plannedDaily[d]
        return metricValue(point)
      })

      datasets.push({
        label: t.value('monthly_comparison_planned'),
        data: plannedData,
        borderColor: theme.colors.value.info,
        borderWidth: 2,
        borderDash: [2, 2],
        pointRadius: 0,
        fill: false,
        tension,
        spanGaps: true
      })
    }

    // 4. Goal Line Logic
    // Targets are stored like the API values: distance in kilometers, elevation in meters.
    const targetValue = metricValue(settings.targets)
    if (targetValue && isCumulative) {
      datasets.push({
        label: t.value('monthly_comparison_goal', {
          value: `${formatValue(targetValue)} ${unitLabel.value}`.trim()
        }),
        data: labels.map(() => targetValue),
        borderColor: chartLineColor('amber'),
        borderWidth: 1,
        borderDash: [10, 5],
        pointRadius: 0,
        fill: false,
        tension: 0
      })
    }

    return { labels, datasets }
  })

  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index' as const,
      intersect: false
    },
    plugins: {
      legend: {
        display: true,
        position: 'bottom' as const,
        labels: {
          usePointStyle: true,
          pointStyle: 'circle' as const,
          padding: 16,
          font: { size: 12 },
          color: theme.colors.value.chartText
        }
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        usePointStyle: true,
        callbacks: {
          title: (context: any) => t.value('monthly_comparison_day', { day: context[0].label }),
          label: (context: any) => {
            const val = context.parsed.y
            if (val === null) return ''
            return ` ${context.dataset.label}: ${formatValue(val)} ${unitLabel.value}`.trimEnd()
          }
        }
      }
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: theme.colors.value.chartText,
          font: { size: 12 },
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 8
        },
        border: { display: false }
      },
      y: {
        position: 'right' as const,
        beginAtZero: true,
        grid: {
          drawTicks: false
        },
        ticks: {
          color: theme.colors.value.chartText,
          font: { size: 12 },
          padding: 8,
          callback: (val: any) => formatValue(val)
        },
        border: { display: false }
      }
    }
  }))
</script>
