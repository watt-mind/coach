<script setup lang="ts">
  import { chartAlpha } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { Bar, Line, Scatter, Radar } from 'vue-chartjs'
  import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
  import {
    BarElement,
    CategoryScale,
    Chart as ChartJS,
    Filler,
    Legend,
    LineElement,
    LinearScale,
    LogarithmicScale,
    RadialLinearScale,
    PointElement,
    Title,
    Tooltip,
    type ChartArea,
    type ScriptableContext
  } from 'chart.js'
  import { wellnessOverlayPlugin } from '~/utils/wellness-events'
  import { localizeChartValue } from '~/utils/display-units'
  import { useAnalyticsBus } from '~/composables/useAnalyticsBus'
  import { useBreakpoints } from '@vueuse/core'

  ChartJS.register(
    CategoryScale,
    LinearScale,
    LogarithmicScale,
    RadialLinearScale,
    PointElement,
    LineElement,
    BarElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  ensureChartJsAnnotationDefaults()

  /**
   * Crosshair plugin — draws a synchronized vertical cursor line across all charts.
   * The line follows the hovered position and responds to scrub events from the bus.
   */
  const crosshairPlugin = {
    id: 'crosshairLine',
    afterDraw(chart: any) {
      const xVal = chart._crosshairX
      if (xVal === undefined || xVal === null) return
      const xScale = chart.scales?.x
      if (!xScale) return

      const pixelX = xScale.getPixelForValue(xVal)
      const { top, bottom } = chart.chartArea
      if (pixelX < xScale.left || pixelX > xScale.right) return

      const { ctx } = chart
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(pixelX, top)
      ctx.lineTo(pixelX, bottom)
      ctx.lineWidth = 1
      ctx.strokeStyle = chartAlpha('gray', 0.5)
      ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.restore()
    },
    beforeEvent(chart: any, args: any) {
      const { event } = args
      if (event.type === 'mousemove') {
        const xScale = chart.scales?.x
        if (!xScale) return
        chart._crosshairX = xScale.getValueForPixel(event.x)
        args.changed = true
      } else if (event.type === 'mouseout') {
        chart._crosshairX = undefined
        args.changed = true
      }
    }
  }

  const props = defineProps<{
    data: any
    config: any
    axisUnits: { x: string; y: string; y1: string }
    visualType: string
    wellnessEvents?: any[]
  }>()

  const theme = useTheme()
  const { units: distanceUnits } = useDistanceUnits()
  const user = useUserStore()
  const displayValue = (raw: number, unit: string) =>
    localizeChartValue(raw, unit, distanceUnits.value, user.profile?.weightUnits)
  // Internal names of values without a unit; the legend already names what is shown.
  const UNITLESS = ['load', 'score', 'duration', 'sessions']
  const axisTitle = (unit = '') =>
    UNITLESS.includes(unit) ? '' : unit === 'tss' ? 'TSS' : displayValue(0, unit).unit
  const isZoomLoaded = ref(false)
  const chartRef = ref<any>(null)
  /** The zoom plugin reports a reset like a zoom by the athlete, who then would have picked a range. */
  let isResettingZoom = false

  const breakpoints = useBreakpoints({
    mobile: 0,
    sm: 640
  })
  const isMobile = breakpoints.smaller('sm')

  const { t } = useTranslate('analytics')
  const { onScrub } = useAnalyticsBus()

  // Sync crosshair across pinned charts via the scrub bus
  const stopScrub = onScrub((event) => {
    if (event.workoutId !== props.config.analysis?.workoutId) return
    const chart = chartRef.value?.chart
    if (!chart || chart._crosshairX === event.x) return
    chart._crosshairX = event.x
    chart.draw()
  })

  onUnmounted(() => {
    stopScrub.off()
  })

  onMounted(async () => {
    try {
      const zoomPlugin = (await import('chartjs-plugin-zoom')).default
      ChartJS.register(zoomPlugin)
      isZoomLoaded.value = true
    } catch (e) {
      console.error('[ChartRenderer] Failed to load zoom plugin:', e)
    }
  })

  /**
   * Safely appends hex opacity to a color string.
   * If the color is already rgba/hsla, it returns it as is (ignoring the requested opacity for simplicity,
   * or we could implement a more complex parser if needed).
   */
  const { formatLocalizedDate } = useLocalizedDate()

  function isCalendarDay(label: unknown): label is string {
    return typeof label === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(label)
  }

  const spansYears = computed(() => {
    const dates = props.data?.labels?.filter(isCalendarDay) ?? []
    return dates[0]?.slice(0, 4) !== dates.at(-1)?.slice(0, 4)
  })

  function axisLabel(label: string | number) {
    return isCalendarDay(label)
      ? formatLocalizedDate(label, {
          month: 'short',
          day: 'numeric',
          year: spansYears.value ? 'numeric' : undefined,
          timeZone: 'UTC'
        })
      : label
  }

  function withOpacity(color: string, opacityHex: string) {
    if (!color) return 'transparent'
    if (color.startsWith('#')) return `${color}${opacityHex}`
    return color
  }

  /**
   * Helper to create linear gradients for area fills.
   */
  function createGradient(ctx: CanvasRenderingContext2D, area: ChartArea, color: string) {
    const gradient = ctx.createLinearGradient(0, area.bottom, 0, area.top)
    gradient.addColorStop(0, withOpacity(color, '08')) // Nearly transparent at bottom
    gradient.addColorStop(0.4, withOpacity(color, '30')) // Mid transition
    gradient.addColorStop(1, withOpacity(color, '65')) // Richer at top
    return gradient
  }

  function formatUnitValue(rawValue: number | null | undefined, unit = '') {
    if (rawValue === null || rawValue === undefined || Number.isNaN(rawValue)) return '—'
    const { value, unit: shown } = displayValue(Number(rawValue), unit)

    if (shown === 'lbs') return `${formatNumber(value, 1)} ${shown}`
    if (unit === 'duration') {
      if (Math.abs(value) >= 3600) return `${formatNumber(value / 3600, 1)} h`
      if (Math.abs(value) >= 60) return `${Math.round(value / 60)}m`
      return `${Math.round(value)}s`
    }

    if (shown === 'm' && unit !== 'elevation') {
      if (Math.abs(value) >= 1000) return `${formatNumber(value / 1000, 1)} km`
      return `${formatNumber(value)} m`
    }

    if (unit === 'ml') {
      if (Math.abs(value) >= 1000) return `${formatNumber(value / 1000, 1)} L`
      return `${formatNumber(value)} ml`
    }

    if (unit === '%') return `${Math.round(value)}%`
    return `${roundValue(value)}${shown ? ' ' + shown : ''}`
  }

  function roundValue(value: number) {
    if (Math.abs(value) >= 100 || Number.isInteger(value)) return formatNumber(value)
    return formatNumber(value, 1)
  }

  /** Enough decimals that neighbouring ticks of a distance differ: laps of 0.98 and 1 mi. */
  function distanceTick(value: number, metersPerUnit: number, ticks: { value: number }[]) {
    const step = Math.abs((ticks[1]?.value ?? 0) - (ticks[0]?.value ?? 0)) / metersPerUnit
    const digits = step > 0 ? Math.min(3, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))) : 1
    return formatNumber(value, digits)
  }

  function formatAxisTick(value: number | string, rawUnit = '', ticks: { value: number }[] = []) {
    const raw = Number(value)
    if (Number.isNaN(raw)) return String(value)
    const { value: numeric, unit } = displayValue(raw, rawUnit)

    if (unit === 'lbs') return `${formatNumber(numeric, 1)} ${unit}`
    if (unit === 'duration') {
      if (Math.abs(numeric) >= 3600) return `${roundValue(numeric / 3600)} h`
      if (Math.abs(numeric) >= 60) return `${Math.round(numeric / 60)}m`
      return `${Math.round(numeric)}s`
    }

    if (unit === 'm' && rawUnit !== 'elevation') {
      if (Math.abs(numeric) >= 1000) return `${distanceTick(numeric / 1000, 1000, ticks)} km`
      return `${formatNumber(numeric)} m`
    }

    if (unit === 'mi' && rawUnit === 'm') {
      return `${distanceTick(numeric, 1609.344, ticks)} mi`
    }

    if (unit === 'ml') {
      if (Math.abs(numeric) >= 1000) return `${roundValue(numeric / 1000)} L`
      return `${formatNumber(numeric)} ml`
    }

    if (unit === '%') return `${Math.round(numeric)}%`
    if (unit === 'tss') return `${roundValue(numeric)}`
    if (unit === 'sessions') return `${roundValue(numeric)}`
    if (!unit || unit === 'load' || unit === 'score') return roundValue(numeric)

    return `${roundValue(numeric)} ${unit}`
  }

  function hasAxis(id: string) {
    return Boolean(props.data?.datasets?.some((dataset: any) => dataset.yAxisID === id))
  }

  /** What an axis of its own shows: "Normalized Power (W)". */
  function metricTitle(id: string, unit = '') {
    const label = props.data?.datasets?.find((dataset: any) => dataset.yAxisID === id)?.label || ''
    const shown = axisTitle(unit)
    return shown && !label.includes(shown) ? `${label} (${shown})` : label
  }

  const chartOptions = computed(() => {
    const visualType = props.visualType
    const stacked = visualType === 'stackedBar'
    const isHorizontal = visualType === 'horizontalBar'
    const isScatter = visualType === 'scatter'
    const isCombo = visualType === 'combo'
    // Two metrics of different units, such as watts and TSS, each on its own axis.
    const splitAxes = !isCombo && hasAxis('y1')
    const settings = props.config.settings || {}
    const { triggerScrub, triggerZoom } = useAnalyticsBus()

    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: isMobile.value
          ? { left: 0, right: 0, top: props.wellnessEvents?.length ? 18 : 0, bottom: 0 }
          : { left: 8, right: 8, top: props.wellnessEvents?.length ? 18 : 8, bottom: 8 }
      },
      indexAxis: isHorizontal ? ('y' as const) : ('x' as const),
      onHover: (event: any, elements: any[]) => {
        if (elements.length > 0) {
          const index = elements[0].index
          const datasetIndex = elements[0].datasetIndex
          const point = props.data.datasets[datasetIndex].data[index]
          if (point) {
            triggerScrub({
              x: point.x,
              lat: point.lat,
              lng: point.lng,
              workoutId: props.config.analysis?.workoutId,
              index
            })
          }
        }
      },
      plugins: {
        wellnessOverlays:
          props.wellnessEvents?.length && props.data?.labels
            ? {
                events: props.wellnessEvents,
                dateKeys: props.data.labels
              }
            : undefined,
        annotation: {
          annotations: props.data?.annotations || {}
        },
        legend: {
          display: props.config.styling?.showLegend !== false,
          position: 'bottom' as const,
          labels: {
            filter: (item: any, data: any) => {
              const dataset = data?.datasets?.[item.datasetIndex]
              return !dataset?.overlayMeta?.hiddenFromLegend
            },
            usePointStyle: true,
            boxWidth: 6,
            boxHeight: 6,
            font: { size: 12, weight: 600 }
          }
        },
        tooltip: {
          ...theme.colors.value.chartTooltip,
          padding: 12,
          titleFont: { size: 12, weight: 600 },
          bodyFont: { size: 12 },
          displayColors: true,
          mode: isScatter ? ('nearest' as const) : ('index' as const),
          intersect: isScatter,
          callbacks: {
            title: (items: any[]) => (isScatter ? '' : String(axisLabel(items[0]?.label ?? ''))),
            label: (context: any) => {
              if (context.dataset?.overlayMeta?.hiddenFromTooltip) return ''
              const datasetUnit = context.dataset.unit || ''
              if (isScatter) {
                const xValue = context.raw?.x
                const yValue = context.raw?.y
                const pointLabel = context.raw?.label ? `${context.raw.label}: ` : ''
                return `${pointLabel}${formatUnitValue(xValue, props.axisUnits.x)} / ${formatUnitValue(yValue, props.axisUnits.y)}`
              }

              // Horizontal bars have their value on x and the position of the category on y.
              const value = isHorizontal ? context.parsed?.x : context.parsed?.y
              const axisUnit = isHorizontal
                ? props.axisUnits.x
                : (context.dataset.yAxisID === 'y1' && props.axisUnits.y1) || props.axisUnits.y
              return `${context.dataset.label}: ${formatUnitValue(value, datasetUnit || axisUnit)}`
            }
          }
        },
        zoom: isZoomLoaded.value
          ? {
              pan: {
                enabled: true,
                mode: 'x' as const,
                threshold: 10
              },
              zoom: {
                wheel: { enabled: true },
                pinch: { enabled: true },
                mode: 'x' as const,
                onZoomComplete: ({ chart }: any) => {
                  const x = chart.scales.x
                  // Only a stream has the position in the workout on this axis; others have zones,
                  // laps or the length of an effort there.
                  if (isResettingZoom || props.config.analysis?.mode !== 'stream') return
                  triggerZoom({
                    startX: x.min,
                    endX: x.max,
                    alignment: props.config.analysis?.alignment || 'elapsed_time',
                    workoutId: props.config.analysis?.workoutId
                  })
                }
              }
            }
          : undefined
      },
      scales:
        props.visualType === 'radar'
          ? {
              r: {
                angleLines: { color: theme.colors.value.chartGrid },
                grid: { color: theme.colors.value.chartGrid },
                pointLabels: { font: { size: 12, weight: 600 } },
                ticks: { display: false }
              }
            }
          : {
              x: {
                // Horizontal bars use the x axis for values and y for categories.
                type:
                  props.config.scales?.x?.type ||
                  (isScatter || isHorizontal ? ('linear' as const) : ('category' as const)),
                stacked,
                grid: {
                  display: !isHorizontal
                },
                ticks: {
                  font: { size: 12, weight: 600 },
                  maxTicksLimit: isScatter ? 6 : isMobile.value ? 5 : 8,
                  // Dates stay horizontal and drop out when they don't fit; names may tilt.
                  maxRotation: isCalendarDay(props.data?.labels?.[0]) ? 0 : 50,
                  autoSkip: !isScatter,
                  callback: function (value: number | string, index: number, ticks: any[]) {
                    // On mobile, hide the first and last labels to save space and maintain edge-to-edge feel
                    if (isMobile.value && (index === 0 || index === ticks.length - 1)) {
                      return ''
                    }

                    const xType = props.config.scales?.x?.type
                    if (
                      isScatter ||
                      isHorizontal ||
                      xType === 'logarithmic' ||
                      xType === 'linear'
                    ) {
                      return formatAxisTick(value, props.axisUnits.x, ticks)
                    }

                    if (typeof value === 'number' && Array.isArray(props.data?.labels)) {
                      return axisLabel(props.data.labels[value] ?? value)
                    }

                    return value
                  }
                },
                title: {
                  display:
                    Boolean(axisTitle(props.axisUnits.x)) &&
                    (isScatter || isHorizontal || props.config.scales?.x?.type === 'linear'),
                  text: axisTitle(props.axisUnits.x)
                },
                border: { display: false }
              },
              y: {
                // With indexAxis: 'y', Chart.js needs a categorical index scale on y.
                type:
                  props.config.scales?.y?.type ||
                  (isHorizontal ? ('category' as const) : ('linear' as const)),
                position: 'right' as const,
                stacked,
                min: settings.yScale === 'fixed' ? settings.yMin || 0 : undefined,
                grid: {
                  drawTicks: false
                },
                ticks: {
                  font: { size: 12, weight: 600 },
                  maxTicksLimit: 6,
                  // Let the category scale resolve its labels for horizontal bars.
                  callback: (value: number | string, _index: number, ticks: any[]) =>
                    isHorizontal
                      ? (props.data?.labels?.[Number(value)] ?? value)
                      : formatAxisTick(value, props.axisUnits.y, ticks)
                },
                title: {
                  display: (splitAxes || Boolean(axisTitle(props.axisUnits.y))) && !isHorizontal,
                  text: splitAxes
                    ? metricTitle('y', props.axisUnits.y)
                    : axisTitle(props.axisUnits.y)
                },
                border: { display: false }
              },
              // Without a line on it, the second axis would run from 0 to 1
              ...(hasAxis('y1')
                ? {
                    y1: {
                      position: 'left' as const,
                      grid: { display: false },
                      ticks: {
                        font: { size: 12, weight: 600 },
                        maxTicksLimit: 6,
                        callback: (value: number | string, _index: number, ticks: any[]) =>
                          formatAxisTick(
                            value,
                            splitAxes
                              ? props.axisUnits.y1
                              : props.axisUnits.y1 || props.axisUnits.y,
                            ticks
                          )
                      },
                      title: {
                        display: splitAxes || Boolean(axisTitle(props.axisUnits.y1)),
                        text: splitAxes
                          ? metricTitle('y1', props.axisUnits.y1)
                          : axisTitle(props.axisUnits.y1)
                      },
                      border: { display: false }
                    }
                  }
                : {})
            },
      interaction: {
        mode: isScatter ? ('nearest' as const) : ('index' as const),
        axis: isScatter ? ('xy' as const) : isHorizontal ? ('y' as const) : ('x' as const),
        intersect: isScatter
      }
    } as any
  })

  // Reset visual zoom when data changes to ensure the chart shows the new (possibly filtered) range
  watch(
    () => props.data,
    () => {
      const chart = chartRef.value?.chart
      if (chart && typeof chart.resetZoom === 'function') {
        isResettingZoom = true
        try {
          chart.resetZoom('none')
        } finally {
          isResettingZoom = false
        }
      }
    },
    { deep: false }
  )

  // Apply gradients to datasets if they are line/area charts
  const processedData = computed(() => {
    if (!props.data || !props.data.datasets) return props.data

    const datasets = props.data.datasets.map((ds: any) => {
      // If it's a line chart with fill, use a gradient
      if (ds.type === 'line' && ds.fill) {
        return {
          ...ds,
          backgroundColor: (context: ScriptableContext<'line'>) => {
            const chart = context.chart
            const { ctx, chartArea } = chart
            if (!chartArea) return ds.backgroundColor
            return createGradient(ctx, chartArea, ds.borderColor)
          }
        }
      }
      return ds
    })

    return {
      ...props.data,
      datasets
    }
  })

  const hasRenderableChartData = computed(
    () => Array.isArray(processedData.value?.datasets) && processedData.value.datasets.length > 0
  )
</script>

<template>
  <div class="relative h-full w-full p-0 sm:p-2">
    <Line
      v-if="visualType === 'line' && hasRenderableChartData"
      ref="chartRef"
      :data="processedData"
      :options="chartOptions"
      :plugins="[wellnessOverlayPlugin, crosshairPlugin]"
      :destroy-delay="0"
    />
    <Bar
      v-else-if="
        hasRenderableChartData &&
        (visualType === 'bar' ||
          visualType === 'combo' ||
          visualType === 'stackedBar' ||
          visualType === 'horizontalBar')
      "
      ref="chartRef"
      :data="processedData"
      :options="chartOptions"
      :plugins="[wellnessOverlayPlugin, crosshairPlugin]"
      :destroy-delay="0"
    />
    <Scatter
      v-else-if="visualType === 'scatter' && hasRenderableChartData"
      ref="chartRef"
      :data="processedData"
      :options="chartOptions"
      :plugins="[wellnessOverlayPlugin, crosshairPlugin]"
      :destroy-delay="0"
    />
    <Radar
      v-else-if="visualType === 'radar' && hasRenderableChartData"
      :data="processedData"
      :options="chartOptions"
      :destroy-delay="0"
    />
    <div v-else class="flex h-full items-center justify-center text-xs text-muted">
      {{ t('chart_unsupported', { type: visualType }) }}
    </div>
  </div>
</template>
