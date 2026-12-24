<template>
  <div class="h-[300px] w-full relative">
    <Line :data="chartData" :options="chartOptions" :plugins="plugins" />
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
    plugins?: any[]
  }>()

  const chartSettings = computed(() => ({
    smooth: true,
    showMarkers: true,
    showNowLine: true,
    showProjected: true,
    showWorkoutBars: true,
    opacity: 0.1,
    yScale: 'fixed', // Default to fixed 0-100 for glycogen
    ...props.settings
  }))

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

  const categoryColors: Record<string, string> = {
    GI_DISTRESS: chartColors.orange,
    MUSCLE_PAIN: chartColors.red,
    FATIGUE: chartColors.purple,
    CRAMPING: chartColors.red,
    DIZZINESS: chartColors.amber,
    HUNGER: chartColors.blue
  }

  const chartData = computed(() => {
    return {
      labels: props.points.map((p) => {
        // Only show time for every 4th point or so to avoid crowding, or use day labels
        return p.time
      }),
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
          pointRadius: (ctx: any) => {
            if (!chartSettings.value.showMarkers) return 0
            const p = props.points[ctx.dataIndex]
            return p?.eventType ? 6 : 0
          },
          pointHoverRadius: 8,
          pointBackgroundColor: (ctx: any) => {
            const p = props.points[ctx.dataIndex]
            if (!p?.eventType || !chartSettings.value.showMarkers) return 'transparent'
            if (p.eventIcon === 'i-tabler-layers-intersect') return chartColors.purple
            // Keyed off provenance rather than the label's wording.
            if (p.eventProvenance && p.eventProvenance !== 'logged') return chartColors.purple
            return p.eventType === 'workout' ? chartColors.red : chartColors.green
          },
          pointStyle: (ctx: any) => {
            const p = props.points[ctx.dataIndex]
            if (!chartSettings.value.showMarkers) return 'circle'
            if (p?.eventIcon === 'i-tabler-layers-intersect') return 'triangle'
            if (p?.eventType === 'workout') return 'rectRot'
            if (p?.eventType === 'meal') return 'circle'
            return 'circle'
          }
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
            return event ? categoryColors[event.category] || chartColors.orange : 'transparent'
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
          font: { size: 9, weight: 500 }
        }
      }
    }

    // Add Workout Intensity Bars (Heatmap)
    if (chartSettings.value.showWorkoutBars && props.workouts?.length) {
      props.workouts.forEach((w, i) => {
        const startTs = new Date(w.startTime).getTime()
        const duration = Number(w.durationSec) || 3600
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
                  `${categoryIcons[event.category] || '⚠️'} ${event.category.replace(/_/g, ' ')}`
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
                lines.push(t.value('chart_fluid_intake', { ml: p.eventFluid }))
              } else if (p.fluidDeficit > 0) {
                lines.push(t.value('chart_fluid_debt', { ml: Math.round(p.fluidDeficit) }))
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
          ticks: {
            maxTicksLimit: 12,
            callback: function (value: any) {
              const p = props.points[Number(value)]
              if (!p) return ''
              if (p.time === '00:00') return p.dateKey
              return p.time
            }
          }
        },
        y: {
          min: chartSettings.value.yScale === 'fixed' ? 0 : undefined,
          max: chartSettings.value.yScale === 'fixed' ? 100 : undefined,
          suggestedMin: chartSettings.value.yScale === 'dynamic' ? 20 : undefined,
          suggestedMax: chartSettings.value.yScale === 'dynamic' ? 90 : undefined,
          ticks: { callback: (val: any) => `${val}%` }
        }
      }
    }
  })
</script>
