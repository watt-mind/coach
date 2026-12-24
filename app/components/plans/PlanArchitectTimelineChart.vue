<template>
  <div class="h-[320px] w-full">
    <Chart type="bar" :aria-label="label" :data="chartData" :options="chartOptions" />
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors, type ChartColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
  import { Chart } from 'vue-chartjs'
  import {
    BarController,
    BarElement,
    CategoryScale,
    Chart as ChartJS,
    Legend,
    LineController,
    LineElement,
    LinearScale,
    PointElement,
    Tooltip
  } from 'chart.js'

  const { t } = useTranslate('plans')
  const { colors: theme } = useTheme()

  ChartJS.register(
    CategoryScale,
    LinearScale,
    BarElement,
    PointElement,
    LineElement,
    BarController,
    LineController,
    Tooltip,
    Legend
  )

  ensureChartJsAnnotationDefaults()

  type ChartMetric = 'tss' | 'minutes'

  const props = defineProps<{
    /** What the chart shows, for screen readers. */
    label?: string
    metric: ChartMetric
    selectedWeekId?: string | null
    weeks: Array<{
      weekId: string
      weekNumber: number
      displayWeekNumber?: number
      weekFocus: string
      blockName: string
      blockType: string
      targetMinutes: number
      scheduledMinutes: number
      targetTss: number
      scheduledTss: number
      workoutCount: number
      typeBreakdown?: Array<{
        label: string
        count: number
        minutes: number
        tss: number
      }>
    }>
    blockRanges: Array<{
      blockId: string
      blockName: string
      blockType: string
      startIndex: number
      endIndex: number
    }>
  }>()

  const emit = defineEmits<{
    selectWeek: [weekId: string]
  }>()

  function blockTint(blockType: string, index: number) {
    const type = String(blockType || '').toUpperCase()
    const even = index % 2 === 0

    return chartAlpha(blockColor(type), even ? 0.07 : 0.11)
  }

  function blockColor(type: string): ChartColor {
    if (type.includes('BUILD')) return 'green'
    if (type.includes('PEAK')) return 'cyan'
    if (type.includes('RECOVERY') || type.includes('DELOAD') || type.includes('TAPER')) {
      return 'amber'
    }
    return type.includes('BASE') ? 'blue' : 'gray'
  }

  function blockBorder(blockType: string) {
    return chartAlpha(blockColor(String(blockType || '').toUpperCase()), 0.3)
  }

  // The same sport colours as the week table and the sport icons.
  const activityColors: Record<string, ChartColor> = {
    Run: 'orange',
    Ride: 'green',
    Gym: 'purple',
    'Rest/Recovery': 'amber',
    Other: 'gray'
  }

  const activityKeys: Record<string, string> = {
    Run: 'activity_run',
    Ride: 'activity_ride',
    Gym: 'activity_gym',
    'Rest/Recovery': 'activity_rest',
    Other: 'activity_other'
  }

  const targetLabel = computed(() =>
    props.metric === 'tss' ? t.value('dashboard_target_tss') : t.value('architect_target_minutes')
  )

  const chartData = computed(() => {
    const labels = props.weeks.map((week, index) =>
      t.value('architect_week_short', { number: week.displayWeekNumber ?? index + 1 })
    )
    const targetData = props.weeks.map((week) =>
      props.metric === 'tss' ? week.targetTss : week.targetMinutes
    )
    const activityLabels = ['Run', 'Ride', 'Gym', 'Rest/Recovery', 'Other']
    const stackedDatasets = activityLabels.map((label) => ({
      type: 'bar' as const,
      label: t.value(activityKeys[label]!),
      stack: 'scheduled',
      data: props.weeks.map((week) => {
        const bucket = week.typeBreakdown?.find((entry) => entry.label === label)
        if (!bucket) return 0

        return props.metric === 'tss' ? bucket.tss : bucket.minutes
      }),
      backgroundColor: chartColors[activityColors[label]!],
      borderColor: chartColors.indigo,
      borderWidth: props.weeks.map((week) => (props.selectedWeekId === week.weekId ? 2 : 0)),
      borderSkipped: false,
      borderRadius: 0,
      barPercentage: 0.78,
      categoryPercentage: 0.88
    }))

    return {
      labels,
      datasets: [
        ...stackedDatasets,
        {
          type: 'line' as const,
          label: targetLabel.value,
          data: targetData,
          borderColor: theme.value.chartText,
          backgroundColor: theme.value.chartText,
          pointBackgroundColor: props.weeks.map((week) =>
            props.selectedWeekId === week.weekId ? chartColors.indigo : theme.value.chartText
          ),
          pointBorderColor: theme.value.chartTooltip.backgroundColor,
          pointBorderWidth: 1.5,
          pointRadius: props.weeks.map((week) => (props.selectedWeekId === week.weekId ? 5 : 3)),
          pointHoverRadius: 6,
          tension: 0.28,
          fill: false
        }
      ]
    }
  })

  const chartOptions = computed(() => {
    const axisColor = theme.value.chartText

    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index' as const,
        intersect: false
      },
      onClick: (_event: unknown, elements: Array<{ index: number }>) => {
        const index = elements[0]?.index
        if (index == null) return

        const week = props.weeks[index]
        if (week) {
          emit('selectWeek', week.weekId)
        }
      },
      plugins: {
        legend: {
          position: 'top' as const,
          align: 'start' as const,
          labels: {
            color: axisColor,
            boxWidth: 8,
            boxHeight: 8
          }
        },
        tooltip: {
          callbacks: {
            title: (items: any[]) => {
              const week = props.weeks[items[0]?.dataIndex]
              return week
                ? t.value('architect_chart_title', {
                    block: week.blockName,
                    week: week.displayWeekNumber ?? week.weekNumber
                  })
                : ''
            },
            beforeBody: (items: any[]) => {
              const week = props.weeks[items[0]?.dataIndex]
              return week ? [`"${week.weekFocus}"`, ''] : []
            },
            label: (item: any) => {
              const label = item.dataset.label
              const value = item.raw
              if (value === 0 && label !== targetLabel.value) return undefined
              const unit = props.metric === 'tss' ? ' TSS' : 'm'
              return `${label}: ${value}${unit}`
            },
            footer: (items: any[]) => {
              const week = props.weeks[items[0]?.dataIndex]
              if (!week) return ''

              const scheduled = props.metric === 'tss' ? week.scheduledTss : week.scheduledMinutes
              const target = props.metric === 'tss' ? week.targetTss : week.targetMinutes
              const diff = scheduled - target
              const diffText =
                diff > 0
                  ? ` (+${diff})`
                  : diff < 0
                    ? ` (${diff})`
                    : ` (${t.value('architect_on_target')})`

              return [
                '',
                `${t.value(props.metric === 'tss' ? 'architect_total_tss' : 'architect_total_min', {
                  scheduled,
                  target
                })}${diffText}`,
                t.value('architect_total_sessions', { count: week.workoutCount })
              ]
            }
          }
        },
        annotation: {
          annotations: props.blockRanges.reduce((acc: Record<string, any>, block, index) => {
            acc[`block-${block.blockId}`] = {
              type: 'box',
              xMin: block.startIndex - 0.5,
              xMax: block.endIndex + 0.5,
              yMin: 0,
              yScaleID: 'y',
              backgroundColor: blockTint(block.blockType, index),
              borderColor: blockBorder(block.blockType),
              borderWidth: 1,
              drawTime: 'beforeDatasetsDraw'
            }
            acc[`block-label-${block.blockId}`] = {
              type: 'label',
              xValue: (block.startIndex + block.endIndex) / 2,
              yValue: 0,
              yAdjust: -16,
              content: [
                block.blockName,
                `${props.weeks[block.startIndex]?.weekNumber ?? ''}-${props.weeks[block.endIndex]?.weekNumber ?? ''}`
              ],
              color: axisColor,
              font: {
                size: 12,
                weight: 500
              },
              backgroundColor: 'transparent',
              textStrokeColor: 'transparent',
              padding: 0,
              textAlign: 'center',
              drawTime: 'beforeDatasetsDraw'
            }
            if (props.selectedWeekId) {
              const selectedIndex = props.weeks.findIndex(
                (week) => week.weekId === props.selectedWeekId
              )
              if (selectedIndex >= 0) {
                acc.selectedWeek = {
                  type: 'box',
                  xMin: selectedIndex - 0.5,
                  xMax: selectedIndex + 0.5,
                  yMin: 0,
                  yScaleID: 'y',
                  backgroundColor: chartAlpha('indigo', 0.08),
                  borderColor: chartAlpha('indigo', 0.35),
                  borderWidth: 1,
                  drawTime: 'beforeDatasetsDraw'
                }
              }
            }
            return acc
          }, {})
        }
      },
      scales: {
        x: {
          stacked: true,
          grid: {
            display: false
          },
          ticks: {
            color: axisColor,
            font: {
              size: 12,
              weight: 500
            }
          },
          border: {
            display: false
          }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: {
            drawTicks: false
          },
          ticks: {
            color: axisColor,
            font: {
              size: 12,
              weight: 500
            },
            callback: (value: string | number) =>
              props.metric === 'tss'
                ? `${Math.round(Number(value))}`
                : `${Math.round(Number(value))}m`
          },
          border: {
            display: false
          }
        }
      }
    }
  })
</script>
