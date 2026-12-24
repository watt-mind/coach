<template>
  <div class="pmc-chart w-full">
    <USkeleton v-if="loading" class="h-80 w-full" />

    <p v-else-if="error" class="py-8 text-center text-sm font-medium text-error">{{ error }}</p>

    <div v-else-if="pmcData && !hasLoad" class="py-4">
      <p class="max-w-prose text-base text-toned">{{ t('pmc_empty') }}</p>
      <UButton to="/settings/apps" color="neutral" variant="outline" size="sm" class="mt-3">
        {{ t('pmc_empty_action') }}
      </UButton>
    </div>

    <div v-else-if="pmcData">
      <button type="button" class="text-left" @click="openExplanation('fitness')">
        <span class="text-2xl font-semibold tabular-nums text-highlighted sm:text-3xl">
          {{ statement }}
        </span>
      </button>

      <div class="mt-3 grid grid-cols-3 gap-3 sm:max-w-xl">
        <button
          v-for="metric in metrics"
          :key="metric.type"
          type="button"
          class="min-w-0 self-start text-left"
          @click="openExplanation(metric.type)"
        >
          <span class="block text-sm text-muted">{{ metric.label }}</span>
          <span class="block text-2xl font-semibold tabular-nums" :class="metric.valueClass">
            {{ metric.value }}
          </span>
          <span v-if="metric.note" class="block text-xs font-medium text-muted">
            {{ metric.note }}
          </span>
        </button>
      </div>

      <div class="mt-4 flex items-center gap-4 text-xs font-medium text-muted">
        <span class="flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-data-blue" />{{ t('pmc_fitness') }}
        </span>
        <span class="flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-data-orange" />{{ t('pmc_fatigue') }}
        </span>
      </div>
      <div class="relative h-44 sm:h-60">
        <Line
          :key="`pmc-load-${chartSettings.smooth}-${chartSettings.yScale}`"
          :data="loadData"
          :options="loadOptions"
          :plugins="[ChartDataLabels, endLabelsPlugin]"
        />
      </div>
      <p class="mt-3 flex items-center gap-1.5 text-xs font-medium text-muted">
        <span class="size-2 rounded-full bg-data-amber" />{{ t('pmc_form') }}
      </p>
      <div class="relative h-24">
        <Line
          :key="`pmc-form-${chartSettings.smooth}`"
          :data="formData"
          :options="formOptions"
          :plugins="[endLabelsPlugin]"
        />
      </div>
    </div>

    <!-- Explanation Modal -->
    <UModal
      v-model:open="showExplanation"
      :ui="{ content: 'sm:max-w-lg' }"
      :title="t('pmc_modal_title')"
      :description="t('pmc_modal_description')"
    >
      <template #content>
        <div class="p-6 space-y-4">
          <div class="flex items-center gap-3">
            <div class="p-2 rounded-lg bg-elevated">
              <UIcon
                :name="activeExplanation.icon"
                class="size-6"
                :class="activeExplanation.color"
              />
            </div>
            <div>
              <h3 class="text-base font-semibold text-highlighted">
                {{ activeExplanation.title }}
              </h3>
              <p class="text-xs text-muted font-medium">
                {{ t('pmc_modal_subtitle') }}
              </p>
            </div>
          </div>

          <div class="space-y-4">
            <div class="p-4 bg-muted rounded-xl border border-default">
              <p class="text-sm leading-relaxed text-default font-medium">
                {{ activeExplanation.description }}
              </p>
            </div>

            <div v-if="activeExplanation.formula" class="space-y-1.5">
              <span class="text-xs font-medium text-muted">{{ t('pmc_modal_formula') }}</span>
              <div class="p-3 bg-elevated rounded-lg border border-default">
                <code class="text-xs font-semibold text-info">{{ activeExplanation.formula }}</code>
              </div>
            </div>

            <div class="space-y-1.5">
              <span class="text-xs font-medium text-muted">{{ t('pmc_modal_tip') }}</span>
              <p class="text-xs text-toned leading-relaxed">
                {{ activeExplanation.tip }}
              </p>
            </div>
          </div>

          <div class="flex justify-end pt-2">
            <UButton
              color="neutral"
              variant="outline"
              class="font-semibold text-xs"
              @click="
                () => {
                  showExplanation = false
                }
              "
            >
              {{ t('pmc_modal_close') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { Line } from 'vue-chartjs'
  import { useTranslate } from '@tolgee/vue'
  import { ChartDataLabels } from '~/utils/chart-data-labels'
  import { endLabelsPlugin } from '~/utils/chart-end-labels'
  import {
    getWellnessEventsForDate,
    wellnessOverlayPlugin,
    type WellnessOverlayEvent
  } from '~/utils/wellness-events'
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

  import type { RecoveryContextItem } from '~/types/recovery-context'

  const { enumLabel } = useEnumLabel()
  const { errorText } = useServerMessage()

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    wellnessOverlayPlugin
  )

  const props = defineProps<{
    days?: number | string
    settings?: any
  }>()

  const { t } = useTranslate('performance')
  const { formatLocalizedDate } = useLocalizedDate()
  const userStore = useUserStore()
  const theme = useTheme()
  const loading = ref(true)
  const error = ref<string | null>(null)
  const pmcData = ref<any>(null)
  const rawWellnessEvents = ref<RecoveryContextItem[]>([])
  const withLabels = useRecoveryContextLabels()
  const wellnessEvents = computed<WellnessOverlayEvent[]>(() => withLabels(rawWellnessEvents.value))
  const trainingLoadDisplayMode = computed(
    () => userStore.user?.dashboardSettings?.trainingLoad?.displayMode || 'adjusted'
  )

  const chartSettings = computed(() => ({
    smooth: true,
    showLabels: false,
    showWellnessEvents: true,
    showDailyCheckins: true,
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  const filteredWellnessEvents = computed(() => {
    if (!wellnessEvents.value) return []
    return wellnessEvents.value.filter((event) => {
      if (!chartSettings.value.showDailyCheckins && event.kind === 'daily_checkin') {
        return false
      }
      return true
    })
  })

  const ctlChange = computed(() => {
    if (!pmcData.value?.data?.length) return 0
    const data = pmcData.value.data
    const current = data[data.length - 1]?.ctl || 0
    const start = data[0]?.ctl || 0
    return current - start
  })

  const atlChange = computed(() => {
    if (!pmcData.value?.data?.length) return 0
    const data = pmcData.value.data
    const current = data[data.length - 1]?.atl || 0
    const start = data[0]?.atl || 0
    return current - start
  })

  const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`

  const statement = computed(() => {
    const days = props.days || 90
    let window = t.value('pmc_window_days', { days })
    if (days === 'YTD') window = t.value('pmc_window_ytd')
    else if (Number(days) >= 3650) window = t.value('pmc_window_all')

    const change = Math.round(ctlChange.value)
    const key = change > 0 ? 'pmc_statement_up' : change < 0 ? 'pmc_statement_down' : null
    return t.value(key ?? 'pmc_statement_flat', {
      value: Math.round(pmcData.value?.summary?.currentCTL ?? 0),
      change: Math.abs(change),
      window
    })
  })

  // Only a form that asks for rest is coloured.
  function formClass(tsb: number) {
    if (tsb <= -40) return 'text-error'
    return tsb <= -25 ? 'text-warning' : 'text-highlighted'
  }

  const metrics = computed(() => {
    const summary = pmcData.value?.summary ?? {}
    const tsb = summary.currentTSB ?? 0
    return [
      {
        type: 'fatigue' as const,
        label: t.value('pmc_fatigue'),
        value: (summary.currentATL ?? 0).toFixed(1),
        valueClass: 'text-highlighted',
        note: atlChange.value ? t.value('pmc_change', { change: signed(atlChange.value) }) : ''
      },
      {
        type: 'form' as const,
        label: t.value('pmc_form'),
        value: signed(tsb),
        valueClass: formClass(tsb),
        note: enumLabel(summary.formStatus)
      },
      {
        type: 'tss' as const,
        label: t.value('pmc_card_avg_tss'),
        value: (summary.avgTSS ?? 0).toFixed(1),
        valueClass: 'text-highlighted',
        note: t.value('pmc_per_session')
      }
    ]
  })

  // Explanation Modal Logic
  const showExplanation = ref(false)
  const explanationType = ref<'fitness' | 'fatigue' | 'form' | 'tss'>('fitness')

  const explanations = computed(() => ({
    fitness: {
      title: t.value('pmc_card_fitness'),
      icon: 'i-ph-chart-line-up-bold',
      color: 'text-info',
      description: t.value('pmc_fitness_description'),
      formula: t.value('pmc_fitness_formula'),
      tip: t.value('pmc_fitness_tip')
    },
    fatigue: {
      title: t.value('pmc_card_fatigue'),
      icon: 'i-ph-fire-bold',
      color: 'text-warning',
      description: t.value('pmc_fatigue_description'),
      formula: t.value('pmc_fatigue_formula'),
      tip: t.value('pmc_fatigue_tip')
    },
    form: {
      title: t.value('pmc_card_form'),
      icon: 'i-ph-scales-bold',
      color: 'text-warning',
      description: t.value('pmc_form_description'),
      formula: t.value('pmc_form_formula'),
      tip: t.value('pmc_form_tip')
    },
    tss: {
      title: t.value('pmc_tss_title'),
      icon: 'i-ph-calculator-bold',
      color: 'text-muted',
      description: t.value('pmc_tss_description'),
      formula: 'TSS = (sec * NP * IF) / (FTP * 3600) * 100',
      tip: t.value('pmc_tss_tip')
    }
  }))

  const activeExplanation = computed(() => explanations.value[explanationType.value])

  function openExplanation(type: 'fitness' | 'fatigue' | 'form' | 'tss') {
    explanationType.value = type
    showExplanation.value = true
  }

  // Fetch PMC data
  async function fetchPMCData() {
    loading.value = true
    error.value = null

    try {
      const days = props.days || 90
      const [data, eventData] = await Promise.all([
        $fetch<any, string & {}>('/api/performance/pmc', {
          query: { days: String(days), displayMode: trainingLoadDisplayMode.value }
        }),
        $fetch<any, string & {}>('/api/recovery-context', {
          query: { days: String(days) }
        })
      ])
      pmcData.value = data
      rawWellnessEvents.value = eventData || []
    } catch (e: any) {
      console.error('Error fetching PMC data:', e)
      error.value = errorText(e) || t.value('pmc_load_error')
    } finally {
      loading.value = false
    }
  }

  const hasLoad = computed(() => (pmcData.value?.data || []).some((day: any) => day.ctl || day.atl))

  const dates = computed<string[]>(() => (pmcData.value?.data || []).map((day: any) => day.date))
  const labels = computed(() =>
    dates.value.map((date) =>
      formatLocalizedDate(new Date(date), { month: 'short', day: 'numeric', timeZone: 'UTC' })
    )
  )

  function line(key: 'ctl' | 'atl' | 'tsb', label: string, color: string, width: number) {
    return {
      label,
      data: (pmcData.value?.data || []).map((day: any) => day[key]),
      borderColor: color,
      backgroundColor: 'transparent',
      borderWidth: width,
      pointRadius: 0,
      pointHoverRadius: 4,
      tension: chartSettings.value.smooth ? 0.4 : 0,
      fill: false,
      endLabel: (value: number) => `${Math.round(value)}`
    }
  }

  const loadData = computed(() => ({
    labels: labels.value,
    datasets: [
      line('ctl', t.value('pmc_dataset_ctl'), theme.colors.value.get('blue', 500), 3),
      line('atl', t.value('pmc_dataset_atl'), theme.colors.value.get('orange', 500), 1.5)
    ]
  }))

  const formData = computed(() => ({
    labels: labels.value,
    datasets: [
      {
        ...line('tsb', t.value('pmc_dataset_tsb'), theme.colors.value.get('amber', 400), 2),
        endLabel: (value: number) => `${value > 0 ? '+' : ''}${Math.round(value)}`,
        endLabelColor: theme.colors.value.chartText
      }
    ]
  }))

  const tooltip = computed(() => ({
    ...theme.colors.value.chartTooltip,
    titleFont: { size: 12, weight: 500 },
    bodyFont: { size: 12 },
    displayColors: true,
    callbacks: {
      label: (context: any) => `${context.dataset.label}: ${context.parsed.y.toFixed(1)}`,
      afterBody: (items: any[]) => {
        const events = getWellnessEventsForDate(
          filteredWellnessEvents.value,
          dates.value[items[0]?.dataIndex]
        )
        if (!events.length) return ''
        return t.value('pmc_recovery_context', {
          events: events.map((event) => event.label).join(', ')
        })
      }
    }
  }))

  // Both plots use the same axis width, so a day sits at the same place in each.
  const axisWidth = (scale: { width: number }) => {
    scale.width = 36
  }

  const baseOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 8, right: 36 } },
    interaction: { mode: 'index' as const, intersect: false }
  }))

  const loadOptions = computed(() => ({
    ...baseOptions.value,
    plugins: {
      legend: { display: false },
      datalabels: {
        display: (context: any) => {
          if (!chartSettings.value.showLabels || context.datasetIndex !== 0) return false
          // Too many points for the width would overlap.
          return context.chart.width >= context.chart.data.labels.length * 40
        },
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 4,
        font: { size: 12, weight: 500 },
        formatter: (value: any) => Math.round(value)
      },
      tooltip: tooltip.value,
      wellnessOverlays:
        chartSettings.value.showWellnessEvents !== false
          ? {
              events: filteredWellnessEvents.value,
              dateKeys: dates.value.map((value) => new Date(value).toISOString().slice(0, 10))
            }
          : undefined
    },
    scales: {
      x: { grid: { display: false }, ticks: { display: false }, border: { display: false } },
      y: {
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        afterFit: axisWidth,
        grid: { drawTicks: false },
        ticks: { font: { size: 12 }, maxTicksLimit: 5 },
        border: { display: false }
      }
    }
  }))

  const formOptions = computed(() => {
    const values = (pmcData.value?.data || []).map((day: any) => Math.abs(day.tsb || 0))
    const limit = Math.max(10, Math.ceil(Math.max(0, ...values) / 10) * 10)
    return {
      ...baseOptions.value,
      plugins: {
        legend: { display: false },
        datalabels: { display: false },
        tooltip: tooltip.value
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { size: 12 }, maxTicksLimit: 5, maxRotation: 0, autoSkipPadding: 16 },
          border: { display: false }
        },
        y: {
          min: -limit,
          max: limit,
          afterFit: axisWidth,
          grid: {
            drawTicks: false,
            color: (context: any) =>
              context.tick.value === 0
                ? theme.colors.value.chartMuted
                : theme.colors.value.chartGrid
          },
          ticks: { font: { size: 12 }, stepSize: limit },
          border: { display: false }
        }
      }
    }
  })

  // Watch for days prop changes
  watch([() => props.days, trainingLoadDisplayMode], () => {
    fetchPMCData()
  })

  // Load data on mount
  onMounted(() => {
    fetchPMCData()
  })
</script>
