<template>
  <div class="ftp-evolution-chart w-full">
    <USkeleton v-if="loading" class="h-20 w-full" />

    <p v-else-if="error" class="py-4 text-center text-sm font-medium text-error">{{ error }}</p>

    <p v-else-if="!hasData" class="py-4 text-sm text-muted">{{ t('ftp_no_data') }}</p>

    <div v-else class="space-y-3">
      <p v-if="hasCurrentFtp" class="text-2xl font-semibold tabular-nums text-highlighted">
        {{ statement }}
      </p>
      <p v-else class="text-sm text-muted">{{ t('ftp_not_set') }}</p>

      <p v-if="warning" class="max-w-prose text-sm" :class="warning.class">{{ warning.text }}</p>

      <dl v-if="hasMoved" class="grid grid-cols-3 gap-3 sm:max-w-md">
        <div v-for="stat in stats" :key="stat.label">
          <dt class="text-sm text-muted">{{ stat.label }}</dt>
          <dd class="text-2xl font-semibold tabular-nums text-highlighted">
            {{ stat.value || '–' }} <span class="text-sm font-normal text-muted">W</span>
          </dd>
        </div>
      </dl>

      <UButton
        v-else-if="hasCurrentFtp"
        color="neutral"
        variant="ghost"
        size="sm"
        class="-ml-2"
        :trailing-icon="showHistory ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
        :aria-expanded="showHistory"
        @click="showHistory = !showHistory"
      >
        {{ t('ftp_show_history') }}
      </UButton>

      <template v-if="hasMoved || showHistory || !hasCurrentFtp">
        <div class="relative h-52 sm:h-72">
          <component
            :is="chartSettings.type === 'bar' ? Bar : Line"
            :key="`ftp-evolution-${chartSettings.type}-${chartSettings.smooth}-${chartSettings.yScale}`"
            :data="chartData"
            :options="chartOptions"
            :plugins="[ChartDataLabels]"
          />
        </div>
        <p class="max-w-prose text-sm text-muted">{{ t('ftp_info_text') }}</p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { Bar, Line } from 'vue-chartjs'
  import { useTranslate } from '@tolgee/vue'
  import { formatDateUTC } from '~/composables/useFormat'
  import { ChartDataLabels } from '~/utils/chart-data-labels'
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

  const { errorText } = useServerMessage()

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  const props = defineProps<{
    months?: number | string
    sport?: string
    tags?: string[]
    settings?: any
  }>()

  const { t } = useTranslate('performance')
  const theme = useTheme()
  const loading = ref(true)
  const error = ref<string | null>(null)
  const ftpData = ref<any>(null)

  const chartSettings = computed(() => ({
    type: 'line',
    smooth: false,
    showPoints: true,
    showLabels: false,
    showEstimatedFtp: true,
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  // Only the answer for the latest selection may be shown
  let latestRequest = 0

  // Fetch FTP evolution data
  async function fetchFTPData() {
    const request = ++latestRequest
    loading.value = true
    error.value = null

    try {
      const data = await $fetch<any, string & {}>('/api/performance/ftp-evolution', {
        query: {
          months: props.months || 12,
          sport: props.sport,
          tags: joinTagQuery(props.tags)
        }
      })
      if (request !== latestRequest) return
      ftpData.value = data
    } catch (e: any) {
      console.error('Error fetching FTP data:', e)
      if (request !== latestRequest) return
      error.value = errorText(e) || t.value('ftp_load_error')
    } finally {
      if (request === latestRequest) loading.value = false
    }
  }

  const estimates = computed<any[]>(() =>
    chartSettings.value.showEstimatedFtp ? ftpData.value?.estimatedData || [] : []
  )

  const hasData = computed(() => Boolean(ftpData.value?.data.length || estimates.value.length))

  const hasCurrentFtp = computed(() => Boolean(ftpData.value?.summary?.currentFTP))

  const isBar = computed(() => chartSettings.value.type === 'bar')

  // Chart data computed property
  const chartData = computed(() => {
    if (!hasData.value) {
      return { labels: [], datasets: [] }
    }

    const data = ftpData.value.data
    // `YYYY-MM` keys: either series may have months that the other lacks.
    const months: string[] = [
      ...new Set<string>([...data, ...estimates.value].map((d: any) => d.monthKey))
    ].sort()

    const configuredMap = new Map(data.map((d: any) => [d.monthKey, d.ftp]))
    const estimatedMap = new Map(estimates.value.map((d: any) => [d.monthKey, d.estimatedFtp]))

    const datasets: any[] = [
      {
        label: t.value('ftp_dataset_configured'),
        data: months.map((month) => configuredMap.get(month) ?? null),
        borderColor: freshnessColor.value,
        backgroundColor: isBar.value ? `${freshnessColor.value}33` : 'transparent',
        borderWidth: 3,
        pointRadius: (ctx: any) =>
          chartSettings.value.showPoints && configuredMap.get(months[ctx.dataIndex]!) !== undefined
            ? 4
            : 0,
        pointHoverRadius: 6,
        pointBackgroundColor: freshnessColor.value,
        pointBorderColor: theme.colors.value.chartTooltip.backgroundColor,
        pointBorderWidth: 2,
        tension: chartSettings.value.smooth ? 0.35 : 0,
        fill: false,
        spanGaps: true
      }
    ]

    if (chartSettings.value.showEstimatedFtp) {
      datasets.push({
        label: t.value('ftp_dataset_estimated'),
        data: months.map((month) => estimatedMap.get(month) ?? null),
        borderColor: chartColors.green,
        backgroundColor: isBar.value ? `${chartColors.green}33` : 'transparent',
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 2,
        pointHoverRadius: 5,
        pointBackgroundColor: chartColors.green,
        pointBorderColor: theme.colors.value.chartTooltip.backgroundColor,
        pointBorderWidth: 1.5,
        tension: chartSettings.value.smooth ? 0.35 : 0,
        fill: false,
        spanGaps: true
      })
    }

    return {
      labels: months.map((month) => formatDateUTC(`${month}-01`, 'MMM yyyy')),
      datasets
    }
  })

  const freshnessColor = computed(() => {
    const state = ftpData.value?.freshness?.state
    if (state === 'fresh') return chartColors.blue
    if (state === 'aging') return chartLineColor('amber')
    if (state === 'stale') return chartColors.red
    return chartColors.blue
  })

  const showHistory = ref(false)

  const hasMoved = computed(() => {
    const { currentFTP, startingFTP, peakFTP, floorFTP } = ftpData.value?.summary ?? {}
    if (startingFTP === null) return false
    return currentFTP !== startingFTP || peakFTP !== startingFTP || floorFTP !== startingFTP
  })

  const statement = computed(() => {
    const summary = ftpData.value?.summary ?? {}
    const ftp = summary.currentFTP ?? '–'
    if (summary.startingFTP === null) return t.value('ftp_statement_no_history', { ftp })
    const days = ftpData.value?.context?.daysSinceConfiguredChange
    if (ftpData.value?.context?.isConfiguredFlat && typeof days === 'number') {
      return t.value('ftp_statement_unchanged_days', { ftp, days })
    }
    const change = Math.round((summary.improvement ?? 0) * 10) / 10
    if (change > 0)
      return t.value('ftp_statement_up', {
        ftp,
        change: formatNumber(change, 1, { trimZeros: true })
      })
    if (change < 0)
      return t.value('ftp_statement_down', {
        ftp,
        change: formatNumber(Math.abs(change), 1, { trimZeros: true })
      })
    return t.value('ftp_statement_same', { ftp })
  })

  const stats = computed(() => [
    { label: t.value('ftp_current'), value: ftpData.value?.summary.currentFTP },
    { label: t.value('ftp_peak'), value: ftpData.value?.summary.peakFTP },
    { label: t.value('ftp_floor'), value: ftpData.value?.summary.floorFTP }
  ])

  // One line, and only when the value needs checking.
  const warning = computed(() => {
    const freshness = ftpData.value?.freshness
    if (!hasCurrentFtp.value || !freshness || freshness.state === 'fresh') return null
    let text = freshness.message
    if (freshness.state === 'aging') text = t.value('ftp_message_aging')
    if (freshness.state === 'stale') text = t.value('ftp_message_stale')
    if (freshness.state === 'unknown') text = t.value('ftp_message_unknown')
    if (typeof freshness.daysSinceValidation === 'number') {
      text = `${text} ${t.value('ftp_last_validation', { days: freshness.daysSinceValidation })}`
    }
    let tone = 'text-muted'
    if (freshness.state === 'aging') tone = 'text-warning'
    if (freshness.state === 'stale') tone = 'text-error'
    return { text, class: tone }
  })

  // Chart options
  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: { top: 10 }
    },
    plugins: {
      legend: {
        display: true,
        position: 'bottom' as const,
        labels: {
          font: { size: 12, weight: 500 },
          usePointStyle: true,
          boxWidth: 6,
          padding: 20
        }
      },
      datalabels: {
        display: (context: any) => {
          if (!chartSettings.value.showLabels) return false
          if (context.datasetIndex !== 0) return false

          // If too many points for the current width, hide labels to avoid overlap
          const numPoints = context.chart.data.labels.length
          const chartWidth = context.chart.width
          if (chartWidth > 0 && chartWidth < numPoints * 40) return false

          return true
        },
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 8,
        font: { size: 12, weight: 500 },
        formatter: (value: any) => `${value} W`
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        titleFont: { size: 12, weight: 500 },
        bodyFont: { size: 12 },
        displayColors: true,
        callbacks: {
          label: function (context: any) {
            const label = context.dataset?.label || 'FTP'
            return `${label}: ${context.parsed.y} W`
          }
        }
      }
    },
    scales: {
      x: {
        grid: {
          display: false
        },
        ticks: {
          font: { size: 12, weight: 500 },
          autoSkip: true,
          maxTicksLimit: 8
        },
        border: { display: false }
      },
      y: {
        // The length of a bar is its value, so it starts at zero.
        beginAtZero: isBar.value,
        position: 'right' as const,
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        grid: {
          drawTicks: false
        },
        ticks: {
          font: { size: 12, weight: 500 },
          callback: (value: any) => `${value} W`,
          maxTicksLimit: 6
        },
        border: { display: false }
      }
    },
    interaction: {
      mode: 'index' as const,
      intersect: false
    }
  }))

  // Watch for prop changes
  watch(
    () => [props.months, props.sport, props.tags?.join(',')],
    () => {
      fetchFTPData()
    }
  )

  // Load data on mount
  onMounted(() => {
    fetchFTPData()
  })
</script>

<style scoped>
  .ftp-evolution-chart {
    width: 100%;
  }
</style>
