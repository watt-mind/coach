<template>
  <UiFold
    :title="t('usage_analytics_title')"
    :summary="data ? t('usage_requests_count', { count: data.summary?.totalCalls ?? 0 }) : ''"
  >
    <div ref="chartContainer" class="space-y-6 relative">
      <!-- Loading State -->
      <div v-if="loading" class="flex items-center justify-center py-12">
        <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
      </div>

      <!-- Error State -->
      <div v-else-if="loadError" class="flex flex-col items-center gap-3 py-8 text-center">
        <p class="text-sm font-medium text-highlighted">
          {{ $t({ key: 'error_page_failed_title', ns: 'common' }) }}
        </p>
        <p class="text-sm text-muted">
          {{ $t({ key: 'please_try_again', ns: 'common' }) }}
        </p>
        <UButton color="neutral" variant="outline" size="sm" @click="retryLoad">
          {{ $t({ key: 'retry', ns: 'common' }) }}
        </UButton>
      </div>

      <template v-else-if="data">
        <!-- Token Usage Chart -->
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-3">
            {{ t('usage_token_trend') }}
          </h3>
          <div class="relative h-32">
            <svg
              viewBox="0 0 300 100"
              class="w-full h-full"
              preserveAspectRatio="none"
              role="img"
              :aria-label="`${t('usage_token_trend')}: ${dailyData.map((day) => `${day.dateLabel} ${formatNumber(day.tokens)}`).join(', ')}`"
            >
              <!-- Grid lines -->
              <line
                x1="0"
                y1="25"
                x2="300"
                y2="25"
                stroke="currentColor"
                stroke-width="0.5"
                class="text-dimmed"
              />
              <line
                x1="0"
                y1="50"
                x2="300"
                y2="50"
                stroke="currentColor"
                stroke-width="0.5"
                class="text-dimmed"
              />
              <line
                x1="0"
                y1="75"
                x2="300"
                y2="75"
                stroke="currentColor"
                stroke-width="0.5"
                class="text-dimmed"
              />

              <!-- Bar chart -->
              <g v-for="(day, index) in dailyData" :key="index">
                <rect
                  :x="index * (300 / dailyData.length) + 5"
                  :y="100 - (day.tokens / maxTokens) * 90"
                  :width="300 / dailyData.length - 10"
                  :height="(day.tokens / maxTokens) * 90"
                  class="fill-primary hover:fill-primary/80 transition-colors cursor-pointer"
                  @mouseenter="
                    showTooltip($event, `${day.dateLabel}: ${formatNumber(day.tokens)} tokens`)
                  "
                  @mousemove="moveTooltip($event)"
                  @mouseleave="hideTooltip"
                />
              </g>
            </svg>
          </div>
          <div class="flex justify-between text-xs text-muted mt-2">
            <span>{{ dailyData[0]?.dateLabel }}</span>
            <span>{{ dailyData[dailyData.length - 1]?.dateLabel }}</span>
          </div>
        </div>

        <!-- Operations Pie Chart -->
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-3">
            {{ t('usage_operations_distribution') }}
          </h3>
          <div class="space-y-2">
            <div
              v-for="(item, index) in operationData"
              :key="item.operation"
              class="flex items-center gap-3"
            >
              <div class="flex items-center gap-2 flex-1">
                <div
                  class="w-3 h-3 rounded-full flex-shrink-0"
                  :style="{ backgroundColor: getColor(index) }"
                />
                <div class="flex-1 min-w-0">
                  <div class="text-sm truncate">{{ operationName(item.operation) }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <div class="text-sm font-medium">{{ item.percentage }}%</div>
                <div class="text-xs text-muted">({{ item.calls }})</div>
              </div>
            </div>
          </div>

          <!-- Pie Chart Visualization removed as requested -->
        </div>
      </template>

      <!-- Tooltip -->
      <div
        v-if="tooltip.visible"
        class="fixed z-50 px-3 py-2 text-xs font-medium text-inverted bg-inverted rounded shadow-lg pointer-events-none transform -translate-x-1/2 -translate-y-full mb-2 whitespace-nowrap"
        :style="{ left: `${tooltip.x}px`, top: `${tooltip.y - 8}px` }"
      >
        {{ tooltip.content }}
        <div
          class="absolute left-1/2 bottom-0 transform -translate-x-1/2 translate-y-1/2 border-4 border-transparent border-t-(--ui-bg-inverted)"
        ></div>
      </div>
    </div>
  </UiFold>
</template>

<script setup lang="ts">
  import { formatNumber as formatDecimal } from '~/utils/number-format'
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('settings')
  const { operationName } = useOperationName()
  const { formatDateUTC, getUserLocalDate } = useFormat()
  const chartContainer = ref<HTMLElement | null>(null)

  // Tooltip State
  const tooltip = reactive({
    visible: false,
    x: 0,
    y: 0,
    content: ''
  })

  function showTooltip(event: MouseEvent, content: string) {
    tooltip.content = content
    tooltip.visible = true
    moveTooltip(event)
  }

  function moveTooltip(event: MouseEvent) {
    tooltip.x = event.clientX
    tooltip.y = event.clientY
  }

  function hideTooltip() {
    tooltip.visible = false
  }

  const {
    data,
    error: opError,
    status: opStatus,
    refresh: refreshOps
  } = useFetch('/api/analytics/llm-usage', {
    query: {
      days: 30,
      groupBy: 'operation'
    },
    lazy: true,
    server: false
  })

  // Also fetch daily data
  const {
    data: dailyDataRaw,
    error: dailyError,
    status: dailyStatus,
    refresh: refreshDaily
  } = useFetch('/api/analytics/llm-usage', {
    query: {
      days: 7,
      groupBy: 'date'
    },
    lazy: true,
    server: false
  })

  const loading = computed(
    () =>
      opStatus.value === 'pending' ||
      dailyStatus.value === 'pending' ||
      (opStatus.value === 'idle' && !opError.value) ||
      (dailyStatus.value === 'idle' && !dailyError.value)
  )
  const loadError = computed(() => opError.value || dailyError.value)

  async function retryLoad() {
    await Promise.all([refreshOps(), refreshDaily()])
  }

  // Process operation data
  const operationData = computed(() => {
    if (!data.value?.groupedData) return []
    const total = data.value.groupedData.reduce((sum: number, item: any) => sum + item.calls, 0)
    return data.value.groupedData
      .map((item: any) => ({
        operation: item.operation,
        calls: item.calls,
        percentage: total > 0 ? Math.round((item.calls / total) * 100) : 0
      }))
      .sort((a: any, b: any) => b.calls - a.calls)
      .slice(0, 5) // Top 5 operations
  })

  // Process daily data
  const dailyData = computed(() => {
    if (!dailyDataRaw.value?.groupedData) return []
    const items = [...dailyDataRaw.value.groupedData]
      .sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(-7) // Last 7 days

    const maxCalls = Math.max(...items.map((item: any) => item.calls), 1)

    return items.map((item: any) => ({
      date: item.date,
      dateLabel: formatDateLabel(item.date),
      calls: item.calls,
      tokens: item.tokens || 0,
      percentage: (item.calls / maxCalls) * 100
    }))
  })

  const maxTokens = computed(() => {
    return Math.max(...dailyData.value.map((d) => d.tokens), 1)
  })

  // Generate pie chart segments
  const pieSegments = computed(() => {
    const segments: any[] = []
    let currentAngle = -90 // Start at top

    operationData.value.forEach((item, index) => {
      const percentage = item.percentage / 100
      const angle = percentage * 360
      const endAngle = currentAngle + angle

      const x1 = 100 + 90 * Math.cos((currentAngle * Math.PI) / 180)
      const y1 = 100 + 90 * Math.sin((currentAngle * Math.PI) / 180)
      const x2 = 100 + 90 * Math.cos((endAngle * Math.PI) / 180)
      const y2 = 100 + 90 * Math.sin((endAngle * Math.PI) / 180)

      const largeArc = angle > 180 ? 1 : 0

      const path = [`M 100 100`, `L ${x1} ${y1}`, `A 90 90 0 ${largeArc} 1 ${x2} ${y2}`, `Z`].join(
        ' '
      )

      segments.push({
        path,
        color: getColor(index),
        label: operationName(item.operation),
        value: item.calls,
        percentage: item.percentage
      })
      currentAngle = endAngle
    })

    return segments
  })

  function getColor(index: number): string {
    const colors = [
      chartColors.blue, // blue
      chartColors.purple, // purple
      chartColors.pink, // pink
      chartColors.amber, // amber
      chartColors.green, // emerald
      chartColors.cyan, // cyan
      chartColors.orange // orange
    ]
    return colors[index % colors.length] || chartColors.blue
  }

  function formatDateLabel(dateStr: string): string {
    // The days are calendar days in the user's timezone, grouped by the API
    const today = getUserLocalDate()
    const daysAgo = Math.round((today.getTime() - new Date(dateStr).getTime()) / 86400000)

    if (daysAgo === 0) return t.value('usage_today')
    if (daysAgo === 1) return t.value('usage_yesterday')

    return formatDateUTC(dateStr, 'MMM d')
  }

  function formatNumber(num: number | null | undefined): string {
    if (!num || num === 0) return '0'
    if (num >= 1000000) {
      return formatDecimal(num / 1000000, 1) + 'M'
    } else if (num >= 1000) {
      return formatDecimal(num / 1000, 1) + 'K'
    }
    return formatDecimal(num)
  }
</script>
