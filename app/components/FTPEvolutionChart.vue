<template>
  <div class="ftp-evolution-chart h-full w-full">
    <div v-if="loading" class="flex justify-center items-center h-full min-h-[400px]">
      <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary" />
    </div>

    <div v-else-if="error" class="flex items-center justify-center h-full min-h-[400px]">
      <p class="text-red-600 dark:text-red-400 font-black uppercase tracking-widest text-[10px]">
        {{ error }}
      </p>
    </div>

    <div v-else-if="ftpData" class="h-full flex flex-col">
      <div
        v-if="ftpData.data.length === 0"
        class="flex items-center justify-center h-full min-h-[400px] bg-gray-50/50 dark:bg-gray-950/20 rounded-xl border border-dashed border-gray-200 dark:border-gray-800"
      >
        <div class="text-center">
          <UIcon
            name="i-heroicons-bolt-slash"
            class="w-8 h-8 mx-auto mb-3 text-gray-400 opacity-50"
          />
          <p class="text-gray-500 font-black uppercase tracking-widest text-[10px]">
            {{ t('ftp_no_data') }}
          </p>
        </div>
      </div>

      <div v-else class="space-y-8">
        <!-- Summary Stats -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          <div
            class="bg-gray-50 dark:bg-gray-900/50 rounded-xl p-3 sm:p-4 border border-gray-100 dark:border-gray-800"
          >
            <div class="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1 italic">
              {{ t('ftp_current') }}
            </div>
            <div
              class="text-xl sm:text-2xl font-black text-gray-900 dark:text-white tracking-tighter"
            >
              {{ ftpData.summary.currentFTP || '-'
              }}<span class="text-xs ml-1 text-gray-400 font-bold uppercase tracking-widest"
                >W</span
              >
            </div>
          </div>

          <div
            class="bg-gray-50 dark:bg-gray-900/50 rounded-xl p-3 sm:p-4 border border-gray-100 dark:border-gray-800"
          >
            <div class="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1 italic">
              {{ t('ftp_peak') }}
            </div>
            <div
              class="text-xl sm:text-2xl font-black text-gray-900 dark:text-white tracking-tighter"
            >
              {{ ftpData.summary.peakFTP || '-'
              }}<span class="text-xs ml-1 text-gray-400 font-bold uppercase tracking-widest"
                >W</span
              >
            </div>
          </div>

          <div
            class="bg-gray-50 dark:bg-gray-900/50 rounded-xl p-3 sm:p-4 border border-gray-100 dark:border-gray-800"
          >
            <div class="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1 italic">
              {{ t('ftp_floor') }}
            </div>
            <div
              class="text-xl sm:text-2xl font-black text-gray-900 dark:text-white tracking-tighter"
            >
              {{ ftpData.summary.startingFTP || '-'
              }}<span class="text-xs ml-1 text-gray-400 font-bold uppercase tracking-widest"
                >W</span
              >
            </div>
          </div>

          <div
            class="bg-gray-50 dark:bg-gray-900/50 rounded-xl p-3 sm:p-4 border border-gray-100 dark:border-gray-800"
          >
            <div class="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1 italic">
              {{ t('ftp_delta') }}
            </div>
            <div
              class="text-xl sm:text-2xl font-black tracking-tighter"
              :class="ftpData.summary.improvement >= 0 ? 'text-emerald-500' : 'text-red-500'"
            >
              {{
                ftpData.summary.improvement !== null
                  ? (ftpData.summary.improvement > 0 ? '+' : '') + ftpData.summary.improvement + '%'
                  : '-'
              }}
            </div>
          </div>
        </div>

        <!-- Chart -->
        <div class="flex-1 min-h-[300px] relative">
          <Line
            :key="`ftp-evolution-${chartSettings.smooth}-${chartSettings.yScale}`"
            :data="chartData"
            :options="chartOptions"
            :plugins="[ChartDataLabels]"
            :height="300"
          />
        </div>

        <div v-if="ftpData.freshness" class="rounded-xl border px-4 py-3" :class="freshnessClasses">
          <div class="flex items-center gap-2">
            <UIcon name="i-heroicons-shield-exclamation" class="size-4" />
            <p class="text-[10px] font-black uppercase tracking-widest">
              {{ t('ftp_freshness', { state: freshnessLabel }) }}
            </p>
          </div>
          <p class="mt-1 text-[11px] leading-relaxed font-medium">
            {{ ftpData.freshness.message }}
            <span v-if="typeof ftpData.freshness.daysSinceValidation === 'number'">
              {{ t('ftp_last_validation', { days: ftpData.freshness.daysSinceValidation }) }}
            </span>
          </p>
        </div>

        <div
          v-if="ftpData?.context?.isConfiguredFlat"
          class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200"
        >
          <div class="flex items-center gap-2">
            <UIcon name="i-heroicons-exclamation-triangle" class="size-4" />
            <p class="text-[10px] font-black uppercase tracking-widest">
              {{ t('ftp_plateau_title') }}
            </p>
          </div>
          <p class="mt-1 text-[11px] leading-relaxed font-medium">
            {{
              typeof ftpData?.context?.daysSinceConfiguredChange === 'number'
                ? t('ftp_plateau_text_days', { days: ftpData.context.daysSinceConfiguredChange })
                : t('ftp_plateau_text')
            }}
          </p>
        </div>

        <!-- Info Section -->
        <div
          class="p-4 bg-primary-50 dark:bg-primary-950/10 rounded-xl border border-primary-100 dark:border-primary-900/50"
        >
          <h4
            class="text-[10px] font-black uppercase tracking-widest text-primary-600 dark:text-primary-400 mb-1 flex items-center gap-2"
          >
            <UIcon name="i-heroicons-information-circle" class="size-3.5" />
            {{ t('ftp_info_title') }}
          </h4>
          <p
            class="text-[11px] text-primary-800/80 dark:text-primary-200/60 leading-relaxed font-medium"
          >
            {{ t('ftp_info_text') }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { Line } from 'vue-chartjs'
  import { useTranslate } from '@tolgee/vue'
  import ChartDataLabels from 'chartjs-plugin-datalabels'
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
    smooth: false,
    showPoints: true,
    showLabels: false,
    showEstimatedFtp: true,
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  // Fetch FTP evolution data
  async function fetchFTPData() {
    loading.value = true
    error.value = null

    try {
      const data = await $fetch<any, string & {}>('/api/performance/ftp-evolution', {
        query: {
          months: props.months || 12,
          sport: props.sport,
          tags: props.tags?.join(',')
        }
      })
      ftpData.value = data
    } catch (e: any) {
      console.error('Error fetching FTP data:', e)
      error.value = e.data?.message || e.message || t.value('ftp_load_error')
    } finally {
      loading.value = false
    }
  }

  // Chart data computed property
  const chartData = computed(() => {
    if (!ftpData.value?.data || ftpData.value.data.length === 0) {
      return { labels: [], datasets: [] }
    }

    const data = ftpData.value.data
    const estimated = ftpData.value.estimatedData || []
    const labels = [
      ...new Set([...data.map((d: any) => d.month), ...estimated.map((d: any) => d.month)])
    ]

    const configuredMap = new Map(data.map((d: any) => [d.month, d.ftp]))
    const estimatedMap = new Map(estimated.map((d: any) => [d.month, d.estimatedFtp]))

    const datasets: any[] = [
      {
        label: t.value('ftp_dataset_configured'),
        data: labels.map((label: string) => configuredMap.get(label) ?? null),
        borderColor: freshnessColor.value,
        backgroundColor: 'transparent',
        borderWidth: 3,
        pointRadius: (ctx: any) =>
          chartSettings.value.showPoints && configuredMap.get(labels[ctx.dataIndex]) !== undefined
            ? 4
            : 0,
        pointHoverRadius: 6,
        pointBackgroundColor: freshnessColor.value,
        pointBorderColor: theme.isDark.value ? '#111827' : '#fff',
        pointBorderWidth: 2,
        tension: chartSettings.value.smooth ? 0.35 : 0,
        fill: false,
        spanGaps: true
      }
    ]

    if (chartSettings.value.showEstimatedFtp) {
      datasets.push({
        label: t.value('ftp_dataset_estimated'),
        data: labels.map((label: string) => estimatedMap.get(label) ?? null),
        borderColor: theme.isDark.value ? 'rgba(16, 185, 129, 0.95)' : '#10b981',
        backgroundColor: 'transparent',
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 2,
        pointHoverRadius: 5,
        pointBackgroundColor: theme.isDark.value ? 'rgba(16, 185, 129, 0.95)' : '#10b981',
        pointBorderColor: theme.isDark.value ? '#111827' : '#fff',
        pointBorderWidth: 1.5,
        tension: chartSettings.value.smooth ? 0.35 : 0,
        fill: false,
        spanGaps: true
      })
    }

    return {
      labels,
      datasets
    }
  })

  const freshnessColor = computed(() => {
    const state = ftpData.value?.freshness?.state
    if (state === 'fresh') return theme.colors.value.get('blue', 500)
    if (state === 'aging') return theme.colors.value.get('amber', 500)
    if (state === 'stale') return theme.colors.value.get('red', 500)
    return theme.colors.value.get('blue', 500)
  })

  const freshnessLabel = computed(() => {
    const state = ftpData.value?.freshness?.state
    if (state === 'fresh') return t.value('ftp_state_fresh')
    if (state === 'aging') return t.value('ftp_state_aging')
    if (state === 'stale') return t.value('ftp_state_stale')
    return state
  })

  const freshnessClasses = computed(() => {
    const state = ftpData.value?.freshness?.state
    if (state === 'fresh') {
      return 'bg-blue-50 text-blue-900 border-blue-200 dark:bg-blue-950/20 dark:text-blue-200 dark:border-blue-900/40'
    }
    if (state === 'aging') {
      return 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/20 dark:text-amber-200 dark:border-amber-900/40'
    }
    if (state === 'stale') {
      return 'bg-red-50 text-red-900 border-red-200 dark:bg-red-950/20 dark:text-red-200 dark:border-red-900/40'
    }
    return 'bg-gray-50 text-gray-900 border-gray-200 dark:bg-gray-900/40 dark:text-gray-200 dark:border-gray-800'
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
          color: '#94a3b8',
          font: { size: 10, weight: 'bold' as const },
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
        color: '#94a3b8',
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 8,
        font: { size: 10, weight: 'bold' as const },
        formatter: (value: any) => `${value}W`
      },
      tooltip: {
        backgroundColor: theme.isDark.value ? '#111827' : '#ffffff',
        titleColor: theme.isDark.value ? '#f3f4f6' : '#111827',
        bodyColor: theme.isDark.value ? '#d1d5db' : '#374151',
        borderColor: theme.isDark.value ? '#374151' : '#e5e7eb',
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 11 },
        displayColors: true,
        callbacks: {
          label: function (context: any) {
            const label = context.dataset?.label || 'FTP'
            return `${label}: ${context.parsed.y}W`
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
          color: '#94a3b8',
          font: { size: 10, weight: 'bold' as const },
          autoSkip: true,
          maxTicksLimit: 8
        },
        border: { display: false }
      },
      y: {
        beginAtZero: false,
        position: 'right' as const,
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        grid: {
          color: theme.isDark.value ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)',
          drawTicks: false
        },
        ticks: {
          color: '#94a3b8',
          font: { size: 10, weight: 'bold' as const },
          callback: (value: any) => `${value}W`,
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
