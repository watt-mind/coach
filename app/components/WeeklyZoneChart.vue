<template>
  <div class="weekly-zone-chart">
    <div v-if="pending" class="flex justify-center items-center py-12">
      <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
    </div>

    <div v-else-if="!data?.weeks?.length" class="text-center py-12">
      <UIcon name="i-ph-chart-bar-bold" class="w-12 h-12 mx-auto mb-4 text-dimmed" />
      <p class="text-muted">{{ t('zones_empty') }}</p>
    </div>

    <div v-else-if="!hasData.power && !hasData.hr" class="text-center py-12">
      <UIcon name="i-ph-chart-bar-bold" class="w-12 h-12 mx-auto mb-4 text-dimmed" />
      <p class="max-w-md mx-auto text-muted">{{ t('zone_chart_empty') }}</p>
      <p v-if="!hasPowerZones" class="max-w-md mx-auto mt-2 text-muted">
        {{ t('zone_chart_power_zones_missing') }}
      </p>
      <p v-if="!hasHrZones" class="max-w-md mx-auto mt-2 text-muted">
        {{ t('zone_chart_hr_zones_missing') }}
      </p>
    </div>

    <div v-else class="space-y-4">
      <UTabs
        :model-value="selectedType"
        :items="[
          { label: t('chart_power'), value: 'power' },
          { label: t('chart_heart_rate'), value: 'hr' }
        ]"
        :content="false"
        size="sm"
        class="w-fit"
        @update:model-value="(value) => (chosenType = value as 'power' | 'hr')"
      />

      <p v-if="!hasData[selectedType]" class="h-52 content-center sm:h-64 text-center text-muted">
        {{ t(noDataKey) }}
      </p>

      <div v-else class="relative h-52 sm:h-64">
        <Bar :data="chartData" :options="chartOptions" :plugins="plugins" />
      </div>

      <!-- Legend -->
      <div v-if="hasData[selectedType]" class="flex flex-wrap gap-x-4 gap-y-1 justify-center pt-2">
        <div v-for="(label, i) in activeLabels" :key="label" class="flex items-center gap-1.5">
          <div class="size-2 rounded-full" :style="{ backgroundColor: getZoneColor(i) }" />
          <span class="text-xs text-muted font-medium">{{ label.split(' ')[0] }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { useTranslate } from '@tolgee/vue'
  import { formatDateUTC } from '~/composables/useFormat'
  import { Bar } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Title,
    Tooltip,
    Legend
  } from 'chart.js'
  import { getZoneColor } from '~/utils/zone-colors'

  ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend)

  export interface WeeklyZonesResponse {
    weeks: Array<{
      weekStart: string
      powerZones: number[]
      hrZones: number[]
      totalDuration: number
    }>
    zoneLabels: {
      power: string[]
      hr: string[]
    }
  }

  const props = defineProps<{
    source?: { data: WeeklyZonesResponse | null | undefined; pending: boolean }
    weeks?: number | string
    sport?: string
    tags?: string[]
    settings?: any
    plugins?: any[]
  }>()

  const chartSettings = computed(() => ({
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  const { t } = useTranslate('performance')
  // Shared with a parent that sums up the shown measurement; null until the athlete picks one.
  const chosenType = defineModel<'power' | 'hr' | null>('type', { default: null })

  const { data, pending } = props.source
    ? { data: computed(() => props.source?.data), pending: computed(() => props.source?.pending) }
    : await useFetch<WeeklyZonesResponse, Error, string & {}>('/api/analytics/weekly-zones', {
        query: computed(() => ({
          weeks: props.weeks || 12,
          sport: props.sport,
          tags: joinTagQuery(props.tags)
        }))
      })

  // Every week of the period is returned, with zeros where nothing was recorded.
  const hasData = computed(() => ({
    power: Boolean(data.value?.weeks?.some((w) => w.powerZones.some((v) => v > 0))),
    hr: Boolean(data.value?.weeks?.some((w) => w.hrZones.some((v) => v > 0)))
  }))

  // Without zones, FTP, threshold or max heart rate, recordings can't be sorted into zones.
  const hasPowerZones = computed(() => Boolean(data.value?.zoneLabels?.power?.length))
  const hasHrZones = computed(() => Boolean(data.value?.zoneLabels?.hr?.length))

  // Power first, unless only heart rate was recorded and the athlete has not chosen.
  const selectedType = computed(
    () => chosenType.value ?? (!hasData.value.power && hasData.value.hr ? 'hr' : 'power')
  )

  const noDataKey = computed(() => {
    if (selectedType.value === 'power') {
      return hasPowerZones.value ? 'zone_chart_no_power' : 'zone_chart_power_zones_missing'
    }
    return hasHrZones.value ? 'zone_chart_no_hr' : 'zone_chart_hr_zones_missing'
  })

  const activeLabels = computed(() => {
    if (!data.value?.zoneLabels) return []
    return selectedType.value === 'power' ? data.value.zoneLabels.power : data.value.zoneLabels.hr
  })

  const chartData = computed(() => {
    if (!data.value?.weeks) return { labels: [], datasets: [] }

    const { weeks } = data.value
    const spansYears = weeks[0]?.weekStart.slice(0, 4) !== weeks.at(-1)?.weekStart.slice(0, 4)
    const labels = weeks.map((w) => {
      const d = new Date(`${w.weekStart}T00:00:00Z`)
      return formatDateUTC(d, spansYears ? 'MMM d, yyyy' : 'MMM d')
    })

    const datasets = []
    const numZones = activeLabels.value.length

    for (let z = 0; z < numZones; z++) {
      const zoneData = data.value.weeks.map((w) => {
        const zones = selectedType.value === 'power' ? w.powerZones : w.hrZones
        return zones[z] || 0
      })

      // Include Z1-Z5 always if they exist in labels, Z6-Z7 only if they have data
      const hasData = zoneData.some((v) => v > 0)
      // Always show at least the first 5 zones if they are defined in labels
      if (hasData || z < 5) {
        datasets.push({
          label: activeLabels.value[z],
          data: zoneData,
          backgroundColor: getZoneColor(z),
          borderRadius: z === numZones - 1 ? 4 : 0,
          stack: 'intensity'
        })
      }
    }

    // Reverse to show Z1 at bottom
    return { labels, datasets }
  })

  const theme = useTheme()

  const chartOptions = computed(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index' as const,
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...theme.colors.value.chartTooltip,
          borderWidth: 1,
          padding: 12,
          titleFont: { size: 12, weight: 'bold' as const },
          bodyFont: { size: 12 },
          displayColors: true,
          boxPadding: 4,
          callbacks: {
            label: (context: any) =>
              ` ${context.dataset.label}: ${formatNumber(context.parsed.y, 1)} h`
          }
        }
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          ticks: {
            font: { size: 12, weight: 500 },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 8
          },
          border: { display: false }
        },
        y: {
          stacked: true,
          beginAtZero: chartSettings.value.yScale !== 'fixed',
          min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
          position: 'right' as const,
          grid: {
            drawTicks: false
          },
          ticks: {
            font: { size: 12, weight: 500 },
            callback: (value: any) => `${value} h`
          },
          border: { display: false }
        }
      }
    }
  })

  const plugins = computed(() => {
    const list = props.plugins || []
    return list
  })
</script>
