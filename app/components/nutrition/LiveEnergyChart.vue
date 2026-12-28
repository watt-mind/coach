<template>
  <div class="h-[240px] w-full relative">
    <Line :key="props.viewMode" :data="chartData" :options="chartOptions" />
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
  import type { EnergyPoint, AthleteJourneyEvent } from '~/types/nutrition'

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
    points: EnergyPoint[]
    ghostPoints?: EnergyPoint[]
    journeyEvents?: AthleteJourneyEvent[]
    viewMode: 'percent' | 'kcal' | 'carbs'
    settings?: any
  }>()

  const chartSettings = computed(() => ({
    smooth: true,
    opacity: 0.1,
    showMarkers: true,
    showNowLine: true,
    showProjected: true,
    yScale: 'fixed',
    ...props.settings
  }))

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
    GI_DISTRESS: chartColors.orange, // Orange
    MUSCLE_PAIN: chartColors.red, // Red
    FATIGUE: chartColors.purple, // Purple
    CRAMPING: chartColors.red,
    DIZZINESS: chartColors.amber, // Yellow
    HUNGER: chartColors.blue // Blue
  }))

  const chartData = computed(() => {
    const isKcal = props.viewMode === 'kcal'
    const isCarbs = props.viewMode === 'carbs'

    const datasets: any[] = [
      {
        label: t.value('chart_energy'),
        data: props.points.map((p) => {
          if (!p) return null
          if (isKcal) return p.kcalBalance
          if (isCarbs) return p.carbBalance
          return p.level
        }),
        borderColor: chartColors.blue,
        borderWidth: 2,
        fill: true,
        tension: chartSettings.value.smooth ? 0.4 : 0,
        // Hexis style: Solid for past, dashed for future
        segment: {
          borderDash: (ctx: any) => {
            const point = props.points[ctx.p1DataIndex]
            if (chartSettings.value.showProjected && point?.isFuture) return [5, 5]
            // An inferred day is drawn apart from a logged one.
            if (point?.intakeProvenance === 'assumed') return [2, 3]
            return undefined
          },
          borderColor: (ctx: any) => {
            const point = props.points[ctx.p1DataIndex]
            if (point?.isFuture) return chartAlpha('blue', 0.5)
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
          gradient.addColorStop(0, chartAlpha('red', op * 0.5)) // Red bottom
          gradient.addColorStop(0.3, chartAlpha('blue', op)) // Blue mid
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
          if (p.eventIcon === 'i-ph-intersect-bold') return chartColors.purple // Purple for mixed/multi
          // Meals the athlete did not log are shown apart from ones they did. Keyed off the
          // point's provenance rather than its label: matching on wording broke the moment the
          // labels were reworded.
          if (p.eventProvenance && p.eventProvenance !== 'logged') return chartColors.purple
          return p.eventType === 'workout' ? chartColors.red : chartColors.green
        },
        pointStyle: (ctx: any) => {
          const p = props.points[ctx.dataIndex]
          if (!chartSettings.value.showMarkers) return 'circle'
          if (p?.eventIcon === 'i-ph-intersect-bold') return 'triangle'
          if (p?.eventType === 'workout') return 'rectRot'
          if (p?.eventType === 'meal') return 'circle'
          return 'circle'
        }
      }
    ]

    // Add Symptom Pips dataset
    if (props.journeyEvents && props.journeyEvents.length > 0) {
      datasets.push({
        label: t.value('chart_symptoms'),
        data: props.points.map((p) => {
          if (!p || !chartSettings.value.showMarkers) return null
          const event = props.journeyEvents?.find((e) => {
            const eTime = new Date(e.timestamp)
            const pTime = p.timestamp
            return Math.abs(eTime.getTime() - pTime) < (15 * 60000) / 2 // Match within interval
          })
          if (!event) return null
          if (isKcal) return p.kcalBalance
          if (isCarbs) return p.carbBalance
          return p.level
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
            const pTime = p?.timestamp
            if (pTime === undefined) return false
            return Math.abs(eTime.getTime() - pTime) < (15 * 60000) / 2
          })
          return event ? categoryColors.value[event.category] || chartColors.orange : 'transparent'
        },
        pointStyle: 'rectRounded',
        showLine: false
      })
    }

    // Add Metabolic Ghost dataset if provided
    if (props.ghostPoints && props.ghostPoints.length > 0) {
      datasets.push({
        label: t.value('chart_ghost'),
        isGhost: true,
        data: props.ghostPoints.map((p) => {
          if (isKcal) return p.kcalBalance
          if (isCarbs) return p.carbBalance
          return p.level
        }),
        borderColor: chartAlpha('purple', 0.3), // Faint purple
        borderWidth: 1.5,
        borderDash: [3, 3],
        fill: false,
        tension: chartSettings.value.smooth ? 0.4 : 0,
        pointRadius: 0, // Ghost line has no points
        pointHitRadius: 0
      })
    }

    return {
      labels: props.points.map((p) => p.time),
      datasets
    }
  })

  const chartOptions = computed(() => {
    const isKcal = props.viewMode === 'kcal'
    const isCarbs = props.viewMode === 'carbs'
    const isFixedPercentScale = chartSettings.value.yScale === 'fixed' && !isKcal && !isCarbs
    const nowIndex = props.points.findIndex((p) => p.isFuture)

    let yMin = isFixedPercentScale ? 0 : undefined
    let yMax = isFixedPercentScale ? 110 : undefined // Add padding above 100% for icons

    // Fixed bounds only make sense for percentage. Balances must retain negative values
    // and their full magnitude in kcal/carbs mode.
    if (props.points.length > 0 && !isFixedPercentScale) {
      const values = props.points.map((p) => {
        if (isKcal) return p.kcalBalance
        if (isCarbs) return p.carbBalance
        return p.level
      })
      const minVal = Math.min(...values)
      const maxVal = Math.max(...values)
      const range = maxVal - minVal

      const step = isKcal ? 100 : isCarbs ? 25 : 10

      // Add 20% padding to top and bottom
      yMin = Math.floor((minVal - range * 0.2) / step) * step
      yMax = Math.ceil((maxVal + range * 0.2) / step) * step

      // Ensure minimum range
      const minRange = isKcal ? 1000 : isCarbs ? 200 : 40
      if (yMax - yMin < minRange) {
        const mid = (yMax + yMin) / 2
        yMin = mid - minRange / 2
        yMax = mid + minRange / 2
      }
    }

    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: {
          bottom: 10,
          top: 10
        }
      },
      interaction: {
        mode: 'index' as const,
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...theme.colors.value.chartTooltip,
          padding: 12,
          titleFont: { size: 14, weight: 500 },
          bodyFont: { size: 12 },
          callbacks: {
            label: (context: any) => {
              const val = context.parsed.y
              // Only show value for main dataset
              if (context.dataset.isGhost) return ''
              if (isKcal)
                return t.value('chart_balance_kcal', {
                  value: `${val > 0 ? '+' : ''}${formatNumber(val, 1, { trimZeros: true })}`
                })
              if (isCarbs)
                return t.value('chart_balance_carbs', {
                  value: `${val > 0 ? '+' : ''}${formatNumber(val, 1, { trimZeros: true })}`
                })
              return t.value('chart_fuel_tank', {
                value: formatNumber(val, 1, { trimZeros: true })
              })
            },
            afterBody: (context: any) => {
              const idx = context[0].dataIndex
              const p = props.points[idx]
              if (!p) return ''

              // 1. Check for Symptom Events first
              const event = props.journeyEvents?.find((e) => {
                const eTime = new Date(e.timestamp)
                const pTime = p?.timestamp
                if (pTime === undefined) return false
                return Math.abs(eTime.getTime() - pTime) < (15 * 60000) / 2
              })

              if (event) {
                let details = `\n${categoryIcons[event.category] || '⚠️'} ${eventName(event) ?? event.category.replace(/_/g, ' ')}`
                details += `\n${t.value('chart_severity', { value: event.severity })}`
                if (event.description) details += `\n"${event.description}"`
                return details
              }

              // 2. Fallback to normal events
              if (!p?.event) return ''

              let icon = p.eventType === 'meal' ? '🍴' : '🚴'
              if (p.eventIcon === 'i-ph-intersect-bold') icon = '🥞' // Pancake/Layers for multi

              let details = `\n${icon} ${p.event}`

              // Add nutritional details if available
              if (p.eventCarbs !== undefined || p.eventFluid !== undefined) {
                const carbs =
                  p.eventCarbs !== undefined
                    ? t.value('chart_impact_carbs', {
                        value: `${p.eventCarbs > 0 ? '+' : ''}${formatNumber(p.eventCarbs, 1, { trimZeros: true })}`
                      })
                    : ''
                const fluid = p.eventFluid !== undefined ? `${formatNumber(p.eventFluid)} ml` : ''
                details += `\n${t.value('chart_impact', { value: [carbs, fluid].filter(Boolean).join(', ') })}`
              }

              if (p.eventProvenance === 'assumed') {
                details += `\n${t.value('chart_assumed_paren')}`
              } else if (p.eventProvenance === 'projected') {
                details += `\n${t.value('chart_planned_paren')}`
              }

              return details
            }
          }
        },
        annotation: {
          annotations: {
            nowLine: {
              type: 'line' as const,
              display: chartSettings.value.showNowLine && nowIndex >= 0,
              xMin: nowIndex >= 0 ? nowIndex : undefined,
              xMax: nowIndex >= 0 ? nowIndex : undefined,
              borderColor: theme.colors.value.chartMuted,
              borderWidth: 1.5,
              label: {
                content: t.value('chart_now'),
                display: true,
                position: 'start' as const,
                backgroundColor: chartColors.gray,
                font: { size: 12, weight: 500 }
              }
            },
            // Highlight optimal zone
            optimalZone: {
              type: 'box' as const,
              yMin: isKcal ? 500 : isCarbs ? 125 : 70,
              yMax: yMax || 110,
              backgroundColor: chartAlpha('green', 0.03),
              borderWidth: 0
            },
            // Highlight danger zone
            dangerZone: {
              type: 'box' as const,
              yMin: yMin || 0,
              yMax: isKcal ? -200 : isCarbs ? -50 : 25,
              backgroundColor: chartAlpha('red', 0.05),
              borderWidth: 0
            }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            maxTicksLimit: 6,
            font: { size: 12, weight: 500 }
          }
        },
        y: {
          min: yMin,
          max: yMax,

          ticks: {
            stepSize: isKcal
              ? Math.ceil(((yMax || 1000) - (yMin || 0)) / 5 / 100) * 100
              : isCarbs
                ? 50
                : 25,
            font: { size: 12 },
            callback: (val: any) => {
              if (isKcal || isCarbs) return `${val > 0 ? '+' : ''}${val}${isCarbs ? 'g' : ''}`
              if (isFixedPercentScale && val > 100) return '' // Hide percentage padding labels
              return `${val}%`
            }
          }
        }
      }
    }
  })
</script>
