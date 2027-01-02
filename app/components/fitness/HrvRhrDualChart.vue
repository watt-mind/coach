<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-base font-semibold text-highlighted">{{ t('hrv_chart_heading') }}</h2>
      <UButton
        :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
        icon="i-ph-gear-six-bold"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="$emit('settings')"
      />
    </div>

    <USkeleton v-if="loading" class="mt-2 h-96 w-full sm:h-[28rem]" />
    <p v-else-if="chartWellnessData.length === 0" class="mt-2 text-sm text-muted">
      {{ t('hrv_chart_empty') }}
    </p>
    <template v-else>
      <p v-if="settings.showAxisTitles !== false" class="mt-2 text-xs font-medium text-muted">
        {{ t('chart_label_hrv') }} (ms)
        <template v-if="note">· {{ note }}</template>
      </p>
      <div class="relative h-44 sm:h-56">
        <ClientOnly>
          <Line
            :key="`hrv-${settings.type}-${settings.yScale}`"
            :data="hrvData"
            :options="hrvOptions"
            :plugins="[...(plugins ?? []), endLabelsPlugin]"
          />
        </ClientOnly>
      </div>
      <p v-if="settings.showAxisTitles !== false" class="mt-3 text-xs font-medium text-muted">
        {{ t('chart_label_rhr') }} (bpm)
      </p>
      <div class="relative h-36 sm:h-40">
        <ClientOnly>
          <Line
            :key="`rhr-${settings.inverseRhr}`"
            :data="rhrData"
            :options="rhrOptions"
            :plugins="[endLabelsPlugin]"
          />
        </ClientOnly>
      </div>
      <p v-if="settings.showBand" class="mt-1 text-xs text-muted">{{ t('hrv_chart_band') }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { endLabelsPlugin } from '~/utils/chart-end-labels'
  import {
    baselineStart,
    minimumBaselineReadings,
    recoveryStatus,
    usualRange,
    type UsualRange
  } from '~/utils/recovery-baseline'
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import { getWellnessEventsForDate, type WellnessOverlayEvent } from '~/utils/wellness-events'

  const props = defineProps<{
    history?: any[]
    wellnessData: any[]
    wellnessEvents?: WellnessOverlayEvent[]
    loading: boolean
    plugins?: any[]
    /** The period's average in words, next to the HRV caption. */
    note?: string
  }>()

  defineEmits(['settings'])

  const { t } = useTranslate('fitness')
  const { formatLocalizedDate } = useLocalizedDate()
  const userStore = useUserStore()
  const theme = useTheme()
  const { dayKey: athleteDay } = useAthleteDay()

  const defaultSettings = {
    type: 'line',
    baselineDays: 30,
    stdDevMultiplier: 1.0,
    yScale: 'dynamic',
    hrvMin: 0,
    inverseRhr: false,
    smooth: true,
    showSleepBars: false,
    showLabels: false,
    showAxisTitles: true,
    showBand: true,
    showWellnessEvents: true,
    showDailyCheckins: false,
    opacity: 0.05
  }

  const settings = computed(() => {
    return userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual || defaultSettings
  })

  const filteredWellnessEvents = computed(() => {
    if (!props.wellnessEvents) return []
    return props.wellnessEvents.filter((event) => {
      if (!settings.value.showDailyCheckins && event.kind === 'daily_checkin') {
        return false
      }
      return true
    })
  })

  /** A line reaches over two missed days; a longer break stays open. */
  const MAX_BRIDGED_DAYS = 3

  const dayKey = (value: string | Date) => new Date(value).toISOString().slice(0, 10)

  // Every calendar day, so that a break in the readings and what happened in it keep their place.
  const chartWellnessData = computed(() => {
    const byDay = new Map(props.wellnessData.map((w) => [dayKey(w.date), w]))
    const days = props.wellnessData
      .filter((w) => w.hrv || w.restingHr)
      .map((w) => dayKey(w.date))
      .sort()
    if (!days.length) return []

    // Up to today, for what was logged after the last reading
    const today = athleteDay.value
    let last = days.at(-1)!
    for (const event of filteredWellnessEvents.value) {
      const end = dayKey(event.endAt) < today ? dayKey(event.endAt) : today
      if (end > last) last = end
    }

    const rows: any[] = []
    for (let day = +new Date(days[0]!); day <= +new Date(last); day += 86_400_000) {
      const key = dayKey(new Date(day))
      rows.push(byDay.get(key) ?? { date: new Date(day).toISOString() })
    }
    return rows
  })

  const chartDateKeys = computed(() => chartWellnessData.value.map((w) => dayKey(w.date)))

  const labels = computed(() => {
    const days = chartDateKeys.value
    const spansYears = days[0]?.slice(0, 4) !== days.at(-1)?.slice(0, 4)
    return days.map((date) =>
      formatLocalizedDate(date, {
        month: 'short',
        day: 'numeric',
        year: spansYears ? 'numeric' : undefined,
        timeZone: 'UTC'
      })
    )
  })

  // The usual range as it stood on each day.
  function rangesOf(key: 'hrv' | 'restingHr') {
    const size = settings.value.baselineDays || 30
    const history = [...(props.history ?? props.wellnessData)]
      .filter((w) => w[key])
      .sort((a, b) => +new Date(a.date) - +new Date(b.date))
    let start = 0
    let end = 0
    return chartWellnessData.value.map((w) => {
      const day = +new Date(w.date)
      while (end < history.length && +new Date(history[end].date) <= day) end++
      const from = baselineStart(day, size)
      while (start < end && +new Date(history[start].date) < from) start++
      const readings = history.slice(start, end).map((record) => record[key])
      return readings.length >= minimumBaselineReadings(size)
        ? usualRange(readings, settings.value.stdDevMultiplier || 1)
        : null
    })
  }

  function band(ranges: (UsualRange | null)[]) {
    if (!settings.value.showBand) return []
    const edge = (values: (number | undefined)[], fill: string | false) => ({
      data: values.map((value) => (value == null ? null : Math.round(value))),
      isBand: true,
      borderColor: 'transparent',
      backgroundColor: theme.colors.value.chartGrid,
      pointRadius: 0,
      pointHoverRadius: 0,
      fill,
      tension: settings.value.smooth ? 0.4 : 0,
      order: 2
    })
    return [
      edge(
        ranges.map((range) => range?.high),
        false
      ),
      edge(
        ranges.map((range) => range?.low),
        '-1'
      )
    ]
  }

  const reading = (value: number | null | undefined) => (value ? Math.round(value) : null)

  /** Whether no line reaches this reading, which then needs a point to be seen. */
  function isAlone(values: (number | null)[], index: number) {
    const near = [
      ...values.slice(Math.max(0, index - MAX_BRIDGED_DAYS), index),
      ...values.slice(index + 1, index + 1 + MAX_BRIDGED_DAYS)
    ]
    return values[index] != null && near.every((value) => value == null)
  }

  const breakLongGaps = {
    borderColor: (line: { p0DataIndex: number; p1DataIndex: number }) =>
      line.p1DataIndex - line.p0DataIndex > MAX_BRIDGED_DAYS ? 'transparent' : undefined
  }

  const hrvRanges = computed(() => rangesOf('hrv'))

  const hrvData = computed(() => {
    const data = chartWellnessData.value

    const values = data.map((w) => reading(w.hrv))

    // Only days below the usual range get a point; everything else is just the line.
    const pointColors = data.map((w, i) => {
      if (w.hrv && w.hrv < (hrvRanges.value[i]?.low ?? 0)) return chartColors.red
      return isAlone(values, i) ? chartColors.blue : 'transparent'
    })

    const datasets: any[] = [
      {
        type: 'bar',
        order: 3,
        label: t.value('chart_sleep_title'),
        data: data.map((w) => w.sleepHours ?? null),
        backgroundColor: chartAlpha('blue', theme.isDark.value ? 0.1 : 0.05),
        borderColor: 'transparent',
        borderWidth: 0,
        yAxisID: 'y2',
        hidden: !settings.value.showSleepBars,
        barPercentage: 0.9,
        categoryPercentage: 0.9
      },
      {
        type: settings.value.type || 'line',
        label: t.value('chart_hrv_title'),
        data: values,
        borderColor: chartColors.blue,
        backgroundColor: settings.value.type === 'bar' ? chartColors.blue : 'transparent',
        fill: false,
        order: 1,
        endLabel: (value: number) => `${value}`,
        tension: settings.value.smooth ? 0.4 : 0,
        yAxisID: 'y',
        pointBackgroundColor: pointColors,
        pointBorderColor: pointColors,
        pointRadius: settings.value.type === 'bar' ? 0 : 3,
        pointHoverRadius: 7,
        spanGaps: true,
        segment: breakLongGaps,
        // Metadata for tooltips/annotations
        metadata: data.map((w, i) => {
          const events = []
          if (
            settings.value.showAlcohol &&
            (w.tags?.toLowerCase().includes('alcohol') || w.rawJson?.alcohol > 0)
          )
            events.push(`🍺 ${t.value('hrv_chart_event_alcohol')}`)
          if (
            settings.value.showIllness &&
            (w.tags?.toLowerCase().includes('sick') ||
              w.tags?.toLowerCase().includes('illness') ||
              w.injury?.toLowerCase().includes('sick'))
          )
            events.push(`🤒 ${t.value('hrv_chart_event_sickness')}`)
          if (settings.value.showSleep && w.sleepHours != null && w.sleepHours < 6)
            events.push(`😴 ${t.value('hrv_chart_event_poor_sleep')}`)

          // High Strain: Check if TSS is high relative to baseline (CTL)
          if (settings.value.showStrain && w.ctl > 0) {
            // If this record has a high TSS activity on same day
            // Since Wellness only has summary, we can check if ATL > CTL by significant margin
            if (w.atl > w.ctl * 1.3) events.push(`⚡ ${t.value('hrv_chart_event_high_strain')}`)
          }

          return events
        })
      }
    ]

    return { labels: labels.value, datasets: [...datasets, ...band(hrvRanges.value)] }
  })

  const rhrData = computed(() => {
    const values = chartWellnessData.value.map((w) => reading(w.restingHr))

    return {
      labels: labels.value,
      datasets: [
        {
          label: t.value('chart_rhr_title'),
          data: values,
          borderColor: chartColors.red,
          borderWidth: 2,
          tension: settings.value.smooth ? 0.4 : 0,
          pointRadius: values.map((_, i) => (isAlone(values, i) ? 3 : 0)),
          pointBackgroundColor: chartColors.red,
          pointHoverRadius: 6,
          spanGaps: true,
          segment: breakLongGaps,
          order: 1,
          endLabel: (value: number) => `${value}`
        },
        ...band(rangesOf('restingHr'))
      ]
    }
  })

  // Both plots use the same axis width, so a day sits at the same place in each.
  const axisWidth = (scale: { width: number }) => {
    scale.width = 36
  }

  const overlays = computed(() =>
    settings.value.showWellnessEvents !== false
      ? { events: filteredWellnessEvents.value, dateKeys: chartDateKeys.value }
      : undefined
  )

  function plotOptions(y: Record<string, unknown>, showDates: boolean, tooltip: object) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      // The upper plot has room for the names of the marked days.
      layout: { padding: { top: showDates ? 8 : 18, right: 36 } },
      interaction: { mode: 'index' as const, intersect: false },
      plugins: {
        wellnessOverlays: overlays.value,
        legend: { display: false },
        datalabels: {
          display: (context: any) =>
            settings.value.showLabels && context.dataset.label === t.value('chart_hrv_title'),
          align: 'top' as const,
          anchor: 'end' as const,
          offset: 4,
          font: { size: 12, weight: 500 }
        },
        tooltip: {
          ...theme.colors.value.chartTooltip,
          // A night without a reading has no bar and no line in the tooltip
          filter: (item: any) =>
            !item.dataset.isBand && !(item.dataset.yAxisID === 'y2' && item.raw === null),
          callbacks: tooltip
        }
      },
      scales: {
        x: {
          offset: settings.value.showSleepBars || settings.value.type === 'bar',
          grid: { display: false },
          ticks: {
            display: showDates,
            font: { size: 12 },
            maxTicksLimit: 5,
            maxRotation: 0,
            autoSkipPadding: 16
          },
          border: { display: false }
        },
        y: {
          afterFit: axisWidth,
          grid: { drawTicks: false, color: theme.colors.value.chartGrid },
          ticks: { font: { size: 12 }, maxTicksLimit: 5 },
          border: { display: false },
          ...y
        },
        y2: { type: 'linear' as const, display: false, min: 0, suggestedMax: 12 }
      }
    }
  }

  function eventsText(dataIndex: number) {
    const events = getWellnessEventsForDate(
      filteredWellnessEvents.value || [],
      chartWellnessData.value[dataIndex]?.date
    )
    if (!events.length) return ''
    return t.value('overview_recovery_context', {
      events: events.map((event) => event.label).join(', ')
    })
  }

  const hrvOptions = computed(() =>
    plotOptions(
      {
        beginAtZero: settings.value.yScale === 'fixed' && !settings.value.hrvMin,
        min: settings.value.yScale === 'fixed' ? settings.value.hrvMin || 0 : undefined,
        suggestedMax: settings.value.yScale === 'fixed' ? 150 : undefined
      },
      false,
      {
        label: (context: any) => {
          const sleep = context.dataset.yAxisID === 'y2'
          return `${context.dataset.label}: ${formatNumber(context.parsed.y, sleep ? 1 : 0)} ${sleep ? 'h' : 'ms'}`
        },
        afterBody: (items: any[]) => {
          const hrvItem = items.find((i) => i.dataset.label === t.value('chart_hrv_title'))
          if (!hrvItem) return ''

          const dataIndex = hrvItem.dataIndex
          // The stored reading, not the rounded point, as the tile classifies it
          const hrv = chartWellnessData.value[dataIndex]!.hrv
          const range = hrvRanges.value[dataIndex]

          const lines = []

          // 1. Contextual Events
          const events = (hrvItem.dataset as any).metadata?.[dataIndex] || []
          if (events.length > 0) {
            lines.push(t.value('hrv_chart_context', { events: events.join(', ') }))
          }

          const markedEvents = eventsText(dataIndex)
          if (markedEvents) lines.push(markedEvents)

          // 2. Recovery Insight
          if (range) {
            const status = recoveryStatus(hrv, range).toLowerCase()
            lines.push(t.value(`hrv_chart_insight_${status}`))
          }

          return lines.join('\n')
        }
      }
    )
  )

  const rhrOptions = computed(() =>
    plotOptions({ reverse: settings.value.inverseRhr }, true, {
      label: (context: any) => `${context.dataset.label}: ${context.parsed.y} bpm`,
      afterBody: (items: any[]) => (items[0] ? eventsText(items[0].dataIndex) : '')
    })
  )
</script>
