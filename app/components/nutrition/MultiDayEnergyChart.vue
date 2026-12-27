<template>
  <div class="relative h-[200px] w-full sm:h-[240px]">
    <Line :data="chartData" :options="chartOptions" />
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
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
  import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
  import type { AthleteJourneyEvent } from '~/types/nutrition'

  const theme = useTheme()

  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()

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

  ensureChartJsAnnotationDefaults()

  const props = defineProps<{
    points: any[]
    journeyEvents?: AthleteJourneyEvent[]
    workouts?: any[]
    highlightedDate?: string | null
    settings?: any
  }>()

  const chartSettings = computed(() => ({
    smooth: true,
    showMarkers: true,
    showNowLine: true,
    showProjected: true,
    showWorkoutBars: true,
    opacity: 0.1,
    yScale: 'dynamic',
    ...props.settings
  }))

  // Over several days the meals are too many to tell apart, so only workouts keep a marker.
  const isMultiDay = computed(() => new Set(props.points.map((p) => p.dateKey)).size > 2)
  const hasMarker = (point: any) =>
    chartSettings.value.showMarkers &&
    !!point?.eventType &&
    (point.eventType === 'workout' || !isMultiDay.value)
  const isLoggedEvent = (point: any) =>
    !point?.eventProvenance || point.eventProvenance === 'logged'

  const weekday = (point: any) =>
    formatLocalizedDate(new Date(`${point.dateKey}T12:00:00`), { weekday: 'short' })

  /** One label per day in the middle of it, or a clock time every six hours. */
  const axisLabels = computed(() => {
    const labels = new Map<number, string>()
    props.points.forEach((point, index) => {
      if (isMultiDay.value) {
        if (point.time === '12:00') labels.set(index, weekday(point))
      } else if (/^(00|06|12|18):00$/.test(point.time)) {
        // One day ends and the next begins at midnight: only the new day gets the label.
        if (point.time === '00:00') labels.delete(index - 1)
        labels.set(index, point.time === '00:00' ? weekday(point) : point.time)
      }
    })
    return labels
  })

  const yRange = computed(() => {
    const levels = props.points.map((p) => p.level).filter((level) => Number.isFinite(level))
    if (chartSettings.value.yScale === 'fixed' || !levels.length) return { min: 0, max: 100 }
    return {
      min: Math.max(0, Math.floor((Math.min(...levels) - 5) / 10) * 10),
      max: Math.min(100, Math.ceil((Math.max(...levels) + 5) / 10) * 10)
    }
  })

  const eventName = useJourneyEventName()
  const categoryIcons: Record<string, string> = {
    GI_DISTRESS: '🤢',
    MUSCLE_PAIN: '🦵',
    FATIGUE: '😴',
    SLEEP: '🌙',
    MOOD: '🎭',
    CRAMPING: '⚡',
    DIZZINESS: '💫',
    HUNGER: '🍴'
  }

  const categoryColors = computed<Record<string, string>>(() => ({
    GI_DISTRESS: chartColors.orange,
    MUSCLE_PAIN: chartColors.red,
    FATIGUE: chartColors.purple,
    CRAMPING: chartColors.red,
    DIZZINESS: chartColors.amber,
    HUNGER: chartColors.blue
  }))

  const chartData = computed(() => {
    return {
      labels: props.points.map((p) => p.time),
      datasets: [
        {
          label: t.value('chart_energy'),
          data: props.points.map((p) => p.level),
          borderColor: chartColors.blue,
          borderWidth: 2,
          fill: true,
          tension: chartSettings.value.smooth ? 0.4 : 0,
          segment: {
            borderDash: (ctx: any) => {
              const point = props.points[ctx.p1DataIndex]
              if (chartSettings.value.showProjected && point?.dataType === 'future') return [5, 5]
              // Barely one day in a hundred carries logged food, so most of the historical curve is
              // inferred from the plan. Drawing it solid would present inference as measurement.
              if (point?.intakeProvenance === 'assumed') return [2, 3]
              return undefined
            },
            borderColor: (ctx: any) => {
              const point = props.points[ctx.p1DataIndex]
              if (point?.dataType === 'future') return chartAlpha('blue', 0.5)
              if (point?.intakeProvenance === 'assumed') return chartAlpha('blue', 0.75)
              return chartColors.blue
            }
          },
          backgroundColor: (context: any) => {
            const chart = context.chart
            const { ctx, chartArea } = chart
            if (!chartArea) return null
            const gradient = ctx.createLinearGradient(0, chartArea.bottom, 0, chartArea.top)
            const op = chartSettings.value.opacity ?? 0.1
            gradient.addColorStop(0, chartAlpha('red', op * 0.5))
            gradient.addColorStop(0.3, chartAlpha('blue', op))
            return gradient
          },
          pointRadius: (ctx: any) => (hasMarker(props.points[ctx.dataIndex]) ? 5 : 0),
          pointHoverRadius: 7,
          pointBorderWidth: 2,
          pointBorderColor: (ctx: any) =>
            props.points[ctx.dataIndex]?.eventType === 'workout'
              ? chartColors.orange
              : chartColors.green,
          pointBackgroundColor: (ctx: any) => {
            const point = props.points[ctx.dataIndex]
            if (!hasMarker(point)) return 'transparent'
            if (point.eventType === 'workout') return chartColors.orange
            return isLoggedEvent(point)
              ? chartColors.green
              : theme.colors.value.chartTooltip.backgroundColor
          },
          pointStyle: (ctx: any) =>
            props.points[ctx.dataIndex]?.eventType === 'workout' ? 'rectRot' : 'circle'
        },
        {
          label: t.value('chart_symptoms'),
          data: props.points.map((p) => {
            if (!p || !chartSettings.value.showMarkers) return null
            const event = props.journeyEvents?.find((e) => {
              const eTime = new Date(e.timestamp)
              const pTime = p.timestamp
              return Math.abs(eTime.getTime() - pTime) < (15 * 60000) / 2
            })
            return event ? p.level : null
          }),
          borderColor: 'transparent',
          pointRadius: (ctx: any) => (chartSettings.value.showMarkers ? 10 : 0),
          pointHoverRadius: (ctx: any) => (chartSettings.value.showMarkers ? 12 : 0),
          pointBackgroundColor: (ctx: any) => {
            const val = ctx.dataset.data[ctx.dataIndex]
            if (val === null || !chartSettings.value.showMarkers) return 'transparent'

            const p = props.points[ctx.dataIndex]
            if (!p) return 'transparent'
            const event = props.journeyEvents?.find((e) => {
              const eTime = new Date(e.timestamp)
              const pTime = p.timestamp
              return Math.abs(eTime.getTime() - pTime) < (15 * 60000) / 2
            })
            return event
              ? categoryColors.value[event.category] || chartColors.orange
              : 'transparent'
          },
          pointStyle: 'rectRounded',
          showLine: false
        }
      ]
    }
  })

  const chartOptions = computed(() => {
    const dayBoundaries: number[] = []
    let lastDay = ''
    props.points.forEach((p, idx) => {
      if (p.dateKey !== lastDay) {
        if (lastDay !== '') dayBoundaries.push(idx)
        lastDay = p.dateKey
      }
    })

    const nowIdx = props.points.findIndex((p) => p.dataType === 'current' && p.isFuture)
    const annotations: any = {
      nowLine: {
        type: 'line' as const,
        xMin: nowIdx >= 0 ? nowIdx : undefined,
        xMax: nowIdx >= 0 ? nowIdx : undefined,
        display: nowIdx >= 0 && chartSettings.value.showNowLine,
        borderColor: theme.colors.value.chartMuted,
        borderWidth: 1.5,
        label: {
          content: t.value('chart_now'),
          display: true,
          position: 'start' as const,
          backgroundColor: chartColors.gray,
          font: { size: 12, weight: 500 }
        }
      }
    }

    // Add Workout Intensity Bars (Heatmap)
    if (chartSettings.value.showWorkoutBars && props.workouts?.length) {
      props.workouts.forEach((w, i) => {
        const startTs = new Date(w.startTime).getTime()
        const duration = Number(w.durationSec ?? 3600)
        const endTs = startTs + duration * 1000
        const rangeStart = props.points[0]?.timestamp
        const rangeEnd = props.points[props.points.length - 1]?.timestamp

        // Do not turn an entirely out-of-range workout into a full-range overlay.
        if (
          !Number.isFinite(startTs) ||
          rangeStart === undefined ||
          rangeEnd === undefined ||
          endTs < rangeStart ||
          startTs > rangeEnd
        ) {
          return
        }

        // Find closest point indices
        const startIdx = props.points.findIndex((p) => p.timestamp >= startTs)
        let endIdx = props.points.findIndex((p) => p.timestamp >= endTs)

        // If workout ends after our points, cap it
        if (endIdx === -1) endIdx = props.points.length - 1

        // If workout starts before our points but ends within, or is fully within
        if (endIdx >= 0) {
          const effectiveStartIdx = startIdx === -1 ? 0 : startIdx
          if (effectiveStartIdx <= endIdx) {
            const intensity = w.intensity || 0.6
            // Map intensity (0.4 - 1.0) to red opacity (0.2 - 0.7)
            const opacity = Math.min(0.8, Math.max(0.1, (intensity - 0.3) * 1.2))

            annotations[`workoutBar${i}`] = {
              type: 'box' as const,
              xMin: effectiveStartIdx,
              xMax: endIdx,
              yMin: 0,
              yMax: 100, // Full height to avoid clipping issues
              backgroundColor: chartAlpha('red', opacity * 0.4), // Slightly lower opacity for full height
              borderColor: 'transparent',
              borderWidth: 0,
              drawTime: 'beforeDatasetsDraw', // Background style
              label: {
                display: false
              }
            }
          }
        }
      })
    }

    // Add Highlighted Day Box
    if (props.highlightedDate) {
      const startIdx = props.points.findIndex((p) => p.dateKey === props.highlightedDate)
      const endIdx = props.points.findLastIndex((p) => p.dateKey === props.highlightedDate)

      if (startIdx >= 0 && endIdx >= 0) {
        annotations.highlightBox = {
          type: 'box' as const,
          xMin: startIdx,
          xMax: endIdx,
          backgroundColor: chartAlpha('blue', 0.1),
          borderColor: 'transparent',
          borderWidth: 0,
          drawTime: 'beforeDatasetsDraw'
        }
      }
    }

    // Add day boundary lines
    dayBoundaries.forEach((idx, i) => {
      annotations[`dayLine${i}`] = {
        type: 'line' as const,
        xMin: idx,
        xMax: idx,
        borderColor: theme.colors.value.chartGrid,
        borderWidth: 1,
        borderDash: [2, 2]
      }
    })

    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          interaction: { mode: 'index', intersect: false },
          callbacks: {
            title: (context: any) => {
              const p = props.points[context[0].dataIndex]
              if (!p) return ''
              return `${p.dateKey} ${p.time}`
            },
            label: (context: any) => {
              return t.value('chart_glycogen', { value: context.raw })
            },
            afterBody: (context: any) => {
              const p = props.points[context[0].dataIndex]
              if (!p) return ''

              // 1. Check for Symptom Events
              const event = props.journeyEvents?.find((e) => {
                const eTime = new Date(e.timestamp)
                const pTime = p?.timestamp
                if (pTime === undefined) return false
                return Math.abs(eTime.getTime() - pTime) < (15 * 60000) / 2
              })

              if (event) {
                const lines = []
                lines.push(
                  `${categoryIcons[event.category] || '⚠️'} ${eventName(event) ?? event.category.replace(/_/g, ' ')}`
                )
                lines.push(t.value('chart_severity', { value: event.severity }))
                if (event.description) lines.push(`"${event.description}"`)
                return lines
              }

              const lines = []
              if (p.eventType === 'workout') {
                lines.push(
                  t.value('chart_workout', { name: p.event || t.value('chart_planned_activity') })
                )
              } else if (p.eventType === 'meal') {
                const fallbackLabel =
                  p.eventProvenance === 'logged'
                    ? t.value('chart_food_logged')
                    : p.eventProvenance === 'assumed'
                      ? t.value('chart_assumed_meal')
                      : t.value('chart_planned_meal')
                lines.push(t.value('chart_event', { name: p.event || fallbackLabel }))
                if (p.eventCarbs) lines.push(t.value('chart_carbs', { grams: p.eventCarbs }))
                // Never let an inferred meal read as something the athlete recorded.
                if (p.eventProvenance === 'assumed') {
                  lines.push(t.value('chart_assumed_note'))
                }
              }

              if (p.eventFluid > 0) {
                lines.push(t.value('chart_fluid_intake', { ml: formatNumber(p.eventFluid) }))
              } else if (p.fluidDeficit > 0) {
                lines.push(t.value('chart_fluid_debt', { ml: formatNumber(p.fluidDeficit) }))
              }

              return lines
            }
          }
        },
        annotation: { annotations }
      },
      scales: {
        x: {
          grid: { display: false },
          afterBuildTicks: (axis: any) => {
            axis.ticks = [...axisLabels.value.keys()].map((value) => ({ value }))
          },
          ticks: {
            autoSkip: false,
            maxRotation: 0,
            font: { size: 12 },
            callback: (value: any) => axisLabels.value.get(Number(value)) ?? ''
          }
        },
        y: {
          ...yRange.value,
          ticks: {
            maxTicksLimit: 5,
            font: { size: 12 },
            callback: (val: any) => `${val}%`
          }
        }
      }
    }
  })
</script>
