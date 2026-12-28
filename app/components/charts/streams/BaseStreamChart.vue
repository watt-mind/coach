<template>
  <div
    :class="['w-full cursor-crosshair select-none', heightClass]"
    @mousedown="handleMouseDown"
    @mouseup="handleMouseUp"
    @mouseleave="handleMouseUp"
    @touchstart.prevent="handleTouchStart"
    @touchmove.prevent="handleTouchMove"
    @touchend="handleTouchEnd"
    @touchcancel="cancelTouch"
  >
    <Line ref="chartRef" :data="chartData" :options="chartOptions" :plugins="[crosshairPlugin]" />
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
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
  import { Line } from 'vue-chartjs'

  const { t } = useTranslate('performance')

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

  interface ChartDataset {
    label: string
    data: (number | null)[]
    color: string
    unit?: string
    /** Writes a value with its unit, where the number alone can't be read. */
    format?: (value: number) => string
  }

  interface Props {
    label?: string
    dataPoints?: (number | null)[]
    labels: any[]
    color?: string
    yAxisLabel?: string
    heightClass?: string
    xAxisLabel?: string
    xAxisType?: 'linear' | 'category'
    highlightIndex?: number | null
    highlightRange?: [number, number] | null
    highlightRanges?: [number, number][] | null
    showXAxis?: boolean
    fixedYAxisWidth?: number
    datasets?: ChartDataset[]
    dragMode?: 'zoom' | 'select'
    formatValue?: (value: number) => string
  }

  const props = withDefaults(defineProps<Props>(), {
    showXAxis: true,
    xAxisType: 'linear',
    heightClass: 'h-64',
    label: '',
    dataPoints: () => [],
    color: chartColors.blue,
    yAxisLabel: '',
    xAxisLabel: '',
    highlightIndex: null,
    highlightRange: null,
    highlightRanges: null,
    fixedYAxisWidth: undefined,
    datasets: undefined,
    formatValue: undefined,
    dragMode: 'zoom'
  })

  const emit = defineEmits(['chart-hover', 'chart-leave', 'chart-zoom', 'chart-select'])

  const safeLabels = computed(() => (Array.isArray(props.labels) ? props.labels : []))
  const hasLabels = computed(() => safeLabels.value.length > 0)

  const chartRef = ref<any>(null)
  const isSelecting = ref(false)
  const selectionStart = ref<number | null>(null)
  const selectionEnd = ref<number | null>(null)

  /** A finger that moves less only reads a value */
  const TOUCH_DRAG_PIXELS = 12
  let touchStartX = 0

  // Custom plugin to draw vertical crosshair line and selection box
  const crosshairPlugin = {
    id: 'crosshair',
    afterDraw: (chart: any) => {
      const activeElements = chart.getActiveElements()
      const ctx = chart.ctx
      const topY = chart.scales.y.top
      const bottomY = chart.scales.y.bottom

      // Draw selection box if dragging
      if (isSelecting.value && selectionStart.value !== null && selectionEnd.value !== null) {
        const startX = chart.scales.x.getPixelForValue(safeLabels.value[selectionStart.value])
        const endX = chart.scales.x.getPixelForValue(safeLabels.value[selectionEnd.value])

        ctx.save()
        ctx.fillStyle = chartAlpha('blue', 0.2) // blue-500 with low opacity
        ctx.fillRect(startX, topY, endX - startX, bottomY - topY)
        ctx.strokeStyle = chartAlpha('blue', 0.5)
        ctx.lineWidth = 1
        ctx.strokeRect(startX, topY, endX - startX, bottomY - topY)
        ctx.restore()
      }

      if (activeElements?.length) {
        const activePoint = activeElements[0]
        const x = activePoint.element.x

        ctx.save()
        ctx.beginPath()
        ctx.moveTo(x, topY)
        ctx.lineTo(x, bottomY)
        ctx.lineWidth = 1
        ctx.strokeStyle = chartAlpha('gray', 0.8)
        ctx.setLineDash([3, 3])
        ctx.stroke()
        ctx.restore()
      }

      // Draw persistent highlight range (e.g. from lap split hover)
      if (props.highlightRange) {
        const [startIdx, endIdx] = props.highlightRange
        // Check if indices are within visible bounds
        if (startIdx >= 0 && endIdx < safeLabels.value.length) {
          const startX = chart.scales.x.getPixelForValue(safeLabels.value[startIdx])
          const endX = chart.scales.x.getPixelForValue(safeLabels.value[endIdx])

          ctx.save()
          ctx.fillStyle = chartAlpha('amber', 0.15) // amber-400 with low opacity
          ctx.fillRect(startX, topY, endX - startX, bottomY - topY)
          ctx.restore()
        }
      }

      // Draw multiple persistent highlight ranges (e.g. from HR zone hover)
      if (props.highlightRanges && props.highlightRanges.length > 0) {
        ctx.save()
        ctx.fillStyle = chartAlpha('red', 0.1) // red-500 with very low opacity

        props.highlightRanges.forEach(([startIdx, endIdx]) => {
          if (startIdx >= 0 && endIdx < safeLabels.value.length) {
            const startX = chart.scales.x.getPixelForValue(safeLabels.value[startIdx])
            const endX = chart.scales.x.getPixelForValue(safeLabels.value[endIdx])
            ctx.fillRect(startX, topY, endX - startX, bottomY - topY)
          }
        })

        ctx.restore()
      }
    }
  }

  watch(
    [() => props.highlightIndex, () => props.highlightRange, () => props.highlightRanges],
    ([newIndex, newRange, newRanges]) => {
      const chart = chartRef.value?.chart
      if (!chart) return

      if (newIndex !== null && newIndex !== undefined && newIndex >= 0) {
        // Trigger tooltip and hover state programmatically
        const tooltip = chart.tooltip
        if (tooltip) {
          // Find the element to get its coordinates for better tooltip placement
          const meta = chart.getDatasetMeta(0)
          const element = meta.data[newIndex]

          if (element) {
            chart.setActiveElements([
              {
                datasetIndex: 0,
                index: newIndex
              }
            ])
            tooltip.setActiveElements(
              [
                {
                  datasetIndex: 0,
                  index: newIndex
                }
              ],
              { x: element.x, y: element.y }
            )
          }
          chart.update('none')
        }
      } else {
        // Clear tooltip and hover state
        chart.setActiveElements([])
        const tooltip = chart.tooltip
        if (tooltip) {
          tooltip.setActiveElements([], { x: 0, y: 0 })
        }
        chart.update('none')
      }
    }
  )

  const heightClass = computed(() => props.heightClass || 'h-64')

  const chartData = computed(() => {
    if (props.datasets && props.datasets.length > 0) {
      // Group unique units to define common axes
      const unitMap = new Map<string, string>()
      props.datasets.forEach((ds) => {
        const unit = ds.unit || 'default'
        if (!unitMap.has(unit)) {
          unitMap.set(unit, `y-${unit}`)
        }
      })

      return {
        labels: safeLabels.value,
        datasets: props.datasets.map((ds) => ({
          label: ds.label,
          data: ds.data,
          borderColor: ds.color,
          backgroundColor: ds.color + '10',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: false,
          tension: 0.1,
          yAxisID: unitMap.get(ds.unit || 'default')
        }))
      }
    }

    return {
      labels: safeLabels.value,
      datasets: [
        {
          label: props.label,
          data: props.dataPoints || [],
          borderColor: props.color || chartColors.blue, // blue-500 default
          backgroundColor: (props.color || chartColors.blue) + '20', // transparent fill
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: true,
          tension: 0.1
        }
      ]
    }
  })

  function withUnit(value: number, unit?: string) {
    const name = unit?.trim()
    if (!name) return `${value}`
    return name === '%' ? `${value}%` : `${value} ${name}`
  }

  function formatterOf(datasetIndex: number) {
    return props.datasets?.length ? props.datasets[datasetIndex]?.format : props.formatValue
  }

  const chartOptions = computed<any>(() => {
    // Generate scale configurations for each unique unit
    const unitScales: Record<string, any> = {}
    if (props.datasets && props.datasets.length > 0) {
      const uniqueUnits = Array.from(new Set(props.datasets.map((ds) => ds.unit || 'default')))
      uniqueUnits.forEach((unit, idx) => {
        unitScales[`y-${unit}`] = {
          type: 'linear',
          // One axis on each side; more would leave no room for the lines.
          display: idx < 2,
          position: idx === 0 ? 'left' : 'right',
          grid: {
            drawOnChartArea: idx === 0
          },
          ticks: {
            maxTicksLimit: 6,
            callback: (value: any) =>
              props.datasets?.find((ds) => ds.unit === unit)?.format?.(value) ??
              withUnit(value, unit === 'default' ? '' : unit)
          }
        }
      })
    }

    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false as const,
      interaction: {
        mode: 'index' as const,
        intersect: false
      },
      onHover: (event: any, elements: any[]) => {
        if (elements && elements.length > 0) {
          const index = elements[0].index
          emit('chart-hover', index)

          if (isSelecting.value && selectionStart.value !== null) {
            selectionEnd.value = index
          }
        } else {
          emit('chart-leave')
        }
      },
      onClick: (event: any, elements: any[]) => {
        // Logic handled by mouse events for drag selection
      },
      // Use raw canvas events for reliable drag selection
      plugins: {
        legend: {
          display: true
        },
        tooltip: {
          enabled: true,
          callbacks: {
            title: () => '', // Hide time from tooltip title
            label: (context: any) => {
              let label = context.dataset.label || ''
              if (label) {
                label += ': '
              }
              if (context.parsed.y !== null) {
                const unit = props.datasets?.[context.datasetIndex]?.unit || props.yAxisLabel || ''
                label +=
                  formatterOf(context.datasetIndex)?.(context.parsed.y) ??
                  withUnit(Math.round(context.parsed.y * 1000) / 1000, unit)
              }
              return label
            }
          }
        }
      },
      scales: {
        x: {
          type: props.xAxisType as 'linear' | 'category',
          display: props.showXAxis && hasLabels.value,
          ...(hasLabels.value && props.xAxisType === 'linear'
            ? {
                min: safeLabels.value[0],
                max: safeLabels.value[safeLabels.value.length - 1]
              }
            : {}),
          bounds: 'ticks',
          ticks: {
            callback: (value: any) => {
              if (props.xAxisType === 'category') return safeLabels.value[value] ?? value
              const seconds = Number(value)
              const h = Math.floor(seconds / 3600)
              const m = Math.floor((seconds % 3600) / 60)
              const s = Math.floor(seconds % 60)
              if (h > 0) {
                return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
              }
              return `${m}:${s.toString().padStart(2, '0')}`
            }
          },
          title: {
            display: props.showXAxis,
            text: props.xAxisLabel || t.value('chart_time')
          }
        },
        ...unitScales,
        // Fallback/Standard Y axis for single-stream mode
        y: {
          display: !props.datasets?.length,
          afterFit: (axis: any) => {
            if (props.fixedYAxisWidth && !props.datasets?.length) {
              axis.width = props.fixedYAxisWidth
            }
          },
          ticks: {
            callback: (value: any) => {
              if (props.datasets?.length) return value
              return props.formatValue?.(value) ?? withUnit(value, props.yAxisLabel)
            }
          },
          title: {
            display: false, // Hide title since we have unit on ticks
            text: props.yAxisLabel
          }
        }
      }
    }
  })

  const handleMouseDown = (e: MouseEvent) => {
    const chart = chartRef.value?.chart
    if (!chart) return

    const points = chart.getElementsAtEventForMode(e, 'index', { intersect: false }, false)
    if (points.length) {
      isSelecting.value = true
      selectionStart.value = points[0].index
      selectionEnd.value = points[0].index
    }
  }

  const handleMouseUp = () => {
    if (isSelecting.value && selectionStart.value !== null && selectionEnd.value !== null) {
      const start = Math.min(selectionStart.value, selectionEnd.value)
      const end = Math.max(selectionStart.value, selectionEnd.value)

      if (end - start > 1) {
        if (props.dragMode === 'select') {
          emit('chart-select', [start, end])
        } else {
          emit('chart-zoom', [start, end])
        }
      }
    }

    isSelecting.value = false
    selectionStart.value = null
    selectionEnd.value = null
  }

  const updateTouchHover = (touch: Touch | null) => {
    const chart = chartRef.value?.chart
    if (!chart || !touch) return

    const rect = chart.canvas.getBoundingClientRect()
    const x = touch.clientX - rect.left
    const y = touch.clientY - rect.top
    const points = chart.getElementsAtEventForMode(
      // With `native` Chart.js takes the position as it is, instead of looking for a mouse
      { x, y, native: touch } as any,
      'index',
      { intersect: false },
      false
    )

    if (!points.length) return

    const index = points[0].index
    const meta = chart.getDatasetMeta(points[0].datasetIndex || 0)
    const element = meta?.data?.[index]

    chart.setActiveElements(
      chart.data.datasets.map((_: unknown, datasetIndex: number) => ({
        datasetIndex,
        index
      }))
    )

    if (chart.tooltip && element) {
      chart.tooltip.setActiveElements(
        chart.data.datasets.map((_: unknown, datasetIndex: number) => ({
          datasetIndex,
          index
        })),
        { x: element.x, y: element.y }
      )
    }

    chart.update('none')
    emit('chart-hover', index)
    return index
  }

  const clearTouchHover = () => {
    const chart = chartRef.value?.chart
    if (chart) {
      chart.setActiveElements([])
      if (chart.tooltip) {
        chart.tooltip.setActiveElements([], { x: 0, y: 0 })
      }
      chart.update('none')
    }

    emit('chart-leave')
  }

  const handleTouchStart = (event: TouchEvent) => {
    // A second finger ends what the first one started
    if (event.touches.length !== 1) return cancelTouch()
    const touch = event.touches[0]!
    touchStartX = touch.clientX
    selectionStart.value = updateTouchHover(touch) ?? null
  }

  const handleTouchMove = (event: TouchEvent) => {
    if (event.touches.length !== 1) return
    const touch = event.touches[0]!
    if (props.dragMode === 'select' && Math.abs(touch.clientX - touchStartX) > TOUCH_DRAG_PIXELS) {
      isSelecting.value = selectionStart.value !== null
    }
    const index = updateTouchHover(touch)
    if (isSelecting.value && index !== undefined) selectionEnd.value = index
  }

  const cancelTouch = () => {
    isSelecting.value = false
    selectionStart.value = null
    selectionEnd.value = null
    clearTouchHover()
  }

  const handleTouchEnd = () => {
    handleMouseUp()
    clearTouchHover()
  }
</script>
