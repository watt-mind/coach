<script setup lang="ts">
  import { chartAlpha, chartColors, chartLineColor, type ChartColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { useDocumentVisibility } from '@vueuse/core'
  import { useActivityRealtime } from '~/composables/useActivityRealtime'
  import { chartUnitForField } from '~/utils/display-units'
  import { useAnalyticsOverlays } from '~/composables/useAnalyticsOverlays'
  import {
    resolveChartGrouping,
    resolveChartMetrics,
    resolveChartOverlays,
    type AnalyticsOverlayType
  } from '~/utils/analytics-presets'
  import {
    alignPreviousPeriod,
    resolveAnalyticsTimeRange,
    resolvePreviousTimeRange
  } from '~/utils/analytics-time-range'
  import { withEventDays, type WellnessOverlayEvent } from '~/utils/wellness-events'
  import ChartRenderer from './ChartRenderer.vue'
  import HeatmapGrid from './HeatmapGrid.vue'
  import MapRenderer from './MapRenderer.vue'
  import DensityHeatmap from './DensityHeatmap.vue'

  const { errorText, serverText } = useServerMessage()
  const { localDay, timezone } = useAthleteDay()
  const withRecoveryLabels = useRecoveryContextLabels()

  interface WidgetDataset {
    label: string
    data: any[]
    color?: string
    backgroundColor?: string | string[]
    /** A list has one colour for each bar, such as the zones. */
    borderColor?: string | string[]
    type?: 'line' | 'bar'
    yAxisID?: string
    showLine?: boolean
    pointRadius?: number | number[]
    fill?: boolean | string
    tension?: number
    borderDash?: number[]
    /** Pairs of points of a recorded series that no line joins, because the sensor was off. */
    outages?: [from: number, to: number][]
    overlayMeta?: Record<string, any>
  }

  interface HeatmapPoint {
    x: string
    y: string
    value: number | null
  }

  interface HeatmapPayload {
    chartType: 'heatmap'
    xLabels: string[]
    yLabels: string[]
    matrix: HeatmapPoint[]
    valueLabel?: string
  }

  interface OverlayAnnotation {
    type: 'line'
    scaleID: 'x' | 'y' | 'y1'
    value: number
    label: string
    borderColor?: string
    borderDash?: number[]
  }

  interface ChartResponsePayload {
    labels?: string[]
    datasets?: WidgetDataset[]
    chartType?: 'heatmap'
    xLabels?: string[]
    yLabels?: string[]
    matrix?: HeatmapPoint[]
    valueLabel?: string
    annotations?: OverlayAnnotation[]
    unsupportedReason?: string
  }

  const { t } = useTranslate('analytics')
  const { presetText } = usePresetText()
  const { seriesText } = useSeriesText()
  const { t: tc } = useTranslate('common')
  const props = defineProps<{
    config: any
  }>()

  const { rollingAverage, computeBand, calculateRegression, averageSeries, calculateDelta } =
    useAnalyticsOverlays()
  const theme = useTheme()
  const loading = ref(false)
  const error = ref<string | null>(null)
  const chartData = ref<any>(null)
  // Axes without a single value look broken, so say what is missing instead.
  const hasNoPoints = computed(() => {
    const datasets = chartData.value?.datasets
    if (loading.value || !Array.isArray(datasets)) return false
    const hasValue = (point: any) =>
      point !== null &&
      point !== undefined &&
      (typeof point !== 'object' || Array.isArray(point) || (point.y ?? null) !== null)
    return !datasets.some((dataset: any) => dataset.data?.some(hasValue))
  })
  const lastFetchedConfig = ref<string | null>(null)
  const wellnessEvents = ref<WellnessOverlayEvent[]>([])
  const activeRequestId = ref(0)

  const seriesColors = computed(() => [
    chartColors.blue,
    chartColors.red,
    chartColors.green,
    chartLineColor('amber'),
    chartColors.purple,
    chartColors.pink,
    chartColors.cyan,
    chartColors.orange
  ])

  /** Presets and the server send the name of a data colour, saved widgets can have a hex value. */
  const lineColor = (color: string) =>
    color in chartColors ? chartLineColor(color as ChartColor) : color
  const areaColor = (color: string) =>
    color in chartColors ? chartColors[color as ChartColor] : color

  // The same colours as on /performance (PMCChart).
  const metricColors = computed<Record<string, string>>(() => ({
    ctl: chartColors.blue,
    atl: chartColors.orange,
    tsb: chartLineColor('amber')
  }))

  const metricUnits: Record<string, string> = {
    durationSec: 'duration',
    elapsedTimeSec: 'duration',
    tss: 'tss',
    trainingLoad: 'load',
    averageWatts: 'W',
    normalizedPower: 'W',
    averageHr: 'bpm',
    distanceMeters: 'm',
    intensity: '',
    calories: 'kcal',
    efficiencyFactor: '',
    decoupling: '%',
    powerHrRatio: '',
    kilojoules: 'kJ',
    trimp: 'load',
    hrLoad: 'load',
    workAboveFtp: 'kJ',
    caloriesGoal: 'kcal',
    protein: 'g',
    proteinGoal: 'g',
    carbs: 'g',
    carbsGoal: 'g',
    fat: 'g',
    fatGoal: 'g',
    fiber: 'g',
    sugar: 'g',
    waterMl: 'ml',
    overallScore: 'score',
    macroBalanceScore: 'score',
    qualityScore: 'score',
    adherenceScore: 'score',
    hydrationScore: 'score',
    startingGlycogenPercentage: '%',
    endingGlycogenPercentage: '%',
    startingFluidDeficit: 'L',
    endingFluidDeficit: 'L',
    hrv: 'ms',
    restingHr: 'bpm',
    sleepHours: 'h',
    sleepScore: '%',
    recoveryScore: '%',
    readiness: '%',
    weight: 'kg',
    ctl: 'load',
    atl: 'load',
    tsb: 'load'
  }

  const visualType = computed(() => props.config.visualType || props.config.type || 'line')
  const isHeatmap = computed(() => visualType.value === 'heatmap')
  const isDensityHeatmap = computed(() => visualType.value === 'density-heatmap')
  const isMap = computed(() => visualType.value === 'map' || visualType.value === 'map-heatmap')

  const activeOverlays = computed(() => resolveChartOverlays(props.config))

  /** A count has no unit of the counted field: 3 sessions, not 3 seconds. */
  function unitOfMetric(index: number) {
    const metric = props.config.metrics?.[index]
    if (!metric?.field) return ''
    return metric.aggregation === 'count' ? 'sessions' : metricUnits[metric.field] || ''
  }

  const axisUnits = computed(() => {
    const primaryMetricUnit = unitOfMetric(0)
    const secondaryMetricUnit = unitOfMetric(1)

    const isScatter = visualType.value === 'scatter' && !props.config.analysis?.alignment

    return {
      x: chartUnitForField(
        props.config.units?.x || '',
        isScatter ? props.config.metrics?.[0]?.field : undefined
      ),
      y: chartUnitForField(
        props.config.units?.y || primaryMetricUnit || '',
        datasetField(isScatter ? 1 : 0)
      ),
      y1: chartUnitForField(props.config.units?.y1 || secondaryMetricUnit || '', datasetField(1))
    }
  })

  const scaleOf = (unit: string) => (unit === 'tss' ? 'load' : unit)

  /** Workouts compared by two metrics that do not share a scale, such as watts and TSS. */
  const splitsMetrics = computed(() => {
    if (!['bar', 'line'].includes(visualType.value)) return false
    if (props.config.comparison?.mode !== 'summary' || props.config.metrics?.length !== 2) {
      return false
    }
    return scaleOf(axisUnits.value.y) !== scaleOf(axisUnits.value.y1)
  })

  /** The recorded field behind a series, for units that depend on it. */
  function datasetField(index: number): string | undefined {
    const analysis = props.config.analysis
    return (
      analysis?.fields?.[index] ??
      props.config.metrics?.[index]?.field ??
      analysis?.field ??
      props.config.comparison?.field
    )
  }

  function resolveDatasetUnit(datasetIndex: number) {
    // With several athletes the metrics repeat for each of them
    const metricCount = props.config.metrics?.length
    const index =
      props.config.scope?.target === 'athletes' && metricCount
        ? datasetIndex % metricCount
        : datasetIndex
    if (props.config.units?.datasets?.[index]) {
      return chartUnitForField(props.config.units.datasets[index], datasetField(index))
    }

    return unitOfMetric(index)
  }

  /** A line of a combo chart needs the second axis only for another unit than the first series. */
  function comboLineAxis(index: number) {
    const unit = resolveDatasetUnit(index)
    const first = resolveDatasetUnit(0)
    return unit && first && scaleOf(unit) === scaleOf(first) ? 'y' : 'y1'
  }

  function resolveTimeRange() {
    return resolveAnalyticsTimeRange(props.config.timeRange, localDay.value)
  }

  function resolveOverlayTypeIds(type: AnalyticsOverlayType) {
    return activeOverlays.value.filter((overlay) => overlay.type === type)
  }

  function normalizeNumericSeries(data: any[]) {
    return data.map((value) => {
      if (value === null || value === undefined || value === '') return null
      const number = Number(value)
      return Number.isNaN(number) ? null : number
    })
  }

  function isOverlayDataset(dataset: any) {
    return Boolean(dataset?.overlayMeta)
  }

  async function fetchWellnessEventOverlays(timeRange: {
    startDate?: string
    endDate?: string
  }): Promise<WellnessOverlayEvent[]> {
    if (!resolveOverlayTypeIds('wellnessEvents').length) return []
    if (props.config.source !== 'wellness' || props.config.scope?.target !== 'self') return []

    try {
      const { startDate, endDate } = timeRange
      const items: WellnessOverlayEvent[] = await ($fetch as any)('/api/recovery-context', {
        query: { startDate, endDate }
      })
      return withEventDays(
        // A check-in every day would cover the whole chart.
        withRecoveryLabels(items.filter(({ kind }) => kind !== 'daily_checkin')),
        (item) => recoveryItemDay(item, timezone.value)
      )
    } catch {
      return []
    }
  }

  function buildAnnotations(
    response: ChartResponsePayload & { lapAnnotations?: Record<string, any> }
  ) {
    const overlays = activeOverlays.value.filter(
      (overlay) => overlay.type === 'targetLine' || overlay.type === 'thresholdLine'
    )

    const annotationEntries: Record<string, any> = {}

    // Merge lap-band box annotations from stream API
    if (response.lapAnnotations) {
      Object.assign(annotationEntries, response.lapAnnotations)
    }

    if (Array.isArray(response.annotations)) {
      response.annotations.forEach((annotation, index) => {
        annotationEntries[`response-${index}`] = {
          type: 'line',
          scaleID: annotation.scaleID,
          value: annotation.value,
          borderColor: annotation.borderColor
            ? lineColor(annotation.borderColor)
            : theme.colors.value.chartMuted,
          borderDash: annotation.borderDash || [6, 6],
          borderWidth: 1.5,
          label: {
            display: true,
            content: seriesText(annotation.label),
            color: theme.colors.value.chartTooltip.titleColor,
            backgroundColor: theme.colors.value.chartTooltip.backgroundColor,
            position: 'end'
          }
        }
      })
    }

    overlays.forEach((overlay) => {
      if (overlay.value === undefined) return
      annotationEntries[overlay.id] = {
        type: 'line',
        scaleID: overlay.axis || 'y',
        value: overlay.value,
        borderColor: lineColor(overlay.color || 'green'),
        borderDash: [6, 6],
        borderWidth: 1.5,
        label: {
          display: true,
          content: presetText(overlay.label),
          color: theme.colors.value.chartTooltip.titleColor,
          backgroundColor: theme.colors.value.chartTooltip.backgroundColor,
          position: 'end'
        }
      }
    })

    return annotationEntries
  }

  function withOpacity(color: string | undefined | null, opacityHex: string) {
    if (!color) return 'transparent'
    if (color.startsWith('#')) return `${color}${opacityHex}`
    return color
  }

  /** Hides the part of a line that crosses an outage. */
  function outageSegment(outages: [from: number, to: number][]) {
    const hidden = new Set(
      outages.flatMap(([from, to]) => Array.from({ length: to - from }, (_, i) => from + i))
    )
    const color = ({ p0DataIndex }: { p0DataIndex: number }) =>
      hidden.has(p0DataIndex) ? 'transparent' : undefined
    return { borderColor: color, backgroundColor: color }
  }

  function normalizeDataset(ds: WidgetDataset, index: number, labelsLength: number) {
    const datasetType =
      visualType.value === 'radar'
        ? undefined
        : ds.type ||
          props.config.styling?.datasetTypes?.[index] ||
          (visualType.value === 'combo'
            ? index === 0
              ? 'bar'
              : 'line'
            : ['bar', 'stackedBar', 'horizontalBar'].includes(visualType.value)
              ? 'bar'
              : props.config.type || 'line')
    const isBarDataset = datasetType === 'bar'
    const resolveColor = isBarDataset ? areaColor : lineColor
    // One colour for each bar, such as the zones.
    const barColors = Array.isArray(ds.borderColor) ? ds.borderColor.map(areaColor) : null
    const singleColor = Array.isArray(ds.borderColor) ? undefined : ds.borderColor
    const color = resolveColor(
      ds.color || singleColor || seriesColors.value[index % seriesColors.value.length]!
    )
    const settings = props.config.settings || {}
    const baseOpacity = Math.round(Math.max(0, Math.min(1, settings.opacity ?? 0.5)) * 255)
      .toString(16)
      .padStart(2, '0')

    return {
      ...ds,
      type: datasetType,
      unit: ds.overlayMeta?.unit || resolveDatasetUnit(index),
      borderColor: barColors ?? color,
      backgroundColor:
        ds.backgroundColor ||
        (barColors
          ? barColors.map((barColor) => withOpacity(barColor, 'cc'))
          : isBarDataset
            ? withOpacity(color, baseOpacity)
            : visualType.value === 'scatter'
              ? color
              : 'transparent'),
      borderWidth: 2,
      borderDash: ds.borderDash,
      tension: ds.tension ?? (settings.smooth === false ? 0 : datasetType === 'line' ? 0.35 : 0),
      fill: ds.fill ?? false,
      yAxisID:
        ds.yAxisID ||
        (visualType.value === 'combo' && datasetType === 'line'
          ? comboLineAxis(index)
          : splitsMetrics.value && index === 1 && !ds.overlayMeta
            ? 'y1'
            : 'y'),
      pointRadius:
        ds.pointRadius ??
        (settings.showPoints ? 3 : visualType.value === 'scatter' ? 4 : labelsLength > 50 ? 0 : 3),
      pointHoverRadius: visualType.value === 'scatter' ? 5 : 4,
      // A recorded sensor series shows its outages; a trend over days connects its points.
      spanGaps: props.config.analysis?.mode !== 'stream' || Boolean(ds.outages),
      ...(ds.outages?.length && { segment: outageSegment(ds.outages) }),
      overlayMeta: ds.overlayMeta
    }
  }

  function enhanceDatasets(
    response: ChartResponsePayload,
    normalizedDatasets: any[],
    previousResponse?: ChartResponsePayload | null
  ) {
    const settings = props.config.settings || {}
    const extraDatasets: any[] = []
    const annotations = buildAnnotations(response)
    const primaryDatasets = normalizedDatasets.filter((dataset) => !isOverlayDataset(dataset))

    const baseline = activeOverlays.value.find((overlay) => overlay.type === 'baselineBand')
    if (baseline && primaryDatasets[0]?.data?.length && visualType.value !== 'scatter') {
      const band = computeBand(
        normalizeNumericSeries(primaryDatasets[0].data),
        baseline.window || 7
      )

      extraDatasets.push(
        normalizeDataset(
          {
            label: t.value('chart_range_upper', { series: primaryDatasets[0].label }),
            data: band.upper,
            yAxisID: primaryDatasets[0].yAxisID,
            color: 'transparent',
            backgroundColor: chartAlpha('gray', 0.08),
            pointRadius: 0,
            overlayMeta: {
              hiddenFromLegend: true,
              hiddenFromTooltip: true,
              unit: primaryDatasets[0].unit
            },
            fill: false
          } as any,
          normalizedDatasets.length,
          response.labels?.length || 0
        ),
        normalizeDataset(
          {
            label: t.value('chart_baseline_band'),
            data: band.lower,
            yAxisID: primaryDatasets[0].yAxisID,
            color: 'transparent',
            backgroundColor: chartAlpha('gray', 0.08),
            pointRadius: 0,
            overlayMeta: {
              hiddenFromLegend: true,
              hiddenFromTooltip: true,
              unit: primaryDatasets[0].unit
            },
            fill: '-1'
          } as any,
          normalizedDatasets.length + 1,
          response.labels?.length || 0
        )
      )
    }

    resolveOverlayTypeIds('rollingAverage').forEach((overlay, overlayIndex) => {
      const overlayTargets =
        primaryDatasets.length > 2 && props.config.scope?.target === 'athletes'
          ? primaryDatasets.slice(0, 1)
          : primaryDatasets

      overlayTargets.forEach((dataset, datasetIndex) => {
        const averaged = rollingAverage(normalizeNumericSeries(dataset.data), overlay.window || 7)
        extraDatasets.push(
          normalizeDataset(
            {
              label: `${dataset.label} · ${presetText(overlay.label)}`,
              data: averaged,
              yAxisID: dataset.yAxisID,
              color:
                seriesColors.value[(overlayIndex + datasetIndex + 4) % seriesColors.value.length],
              type: 'line',
              pointRadius: 0,
              overlayMeta: { unit: dataset.unit }
            } as any,
            normalizedDatasets.length + extraDatasets.length,
            response.labels?.length || 0
          )
        )
      })
    })

    if (resolveOverlayTypeIds('previousPeriod').length && previousResponse?.datasets?.length) {
      previousResponse.datasets.forEach((dataset, index) => {
        extraDatasets.push(
          normalizeDataset(
            {
              ...dataset,
              label: t.value('chart_prior', { series: seriesText(dataset.label) }),
              yAxisID: normalizedDatasets[index]?.yAxisID,
              type: 'line',
              pointRadius: 0,
              color: theme.colors.value.chartMuted,
              borderColor: theme.colors.value.chartMuted,
              borderDash: [6, 6],
              backgroundColor: 'transparent',
              overlayMeta: { unit: resolveDatasetUnit(index) }
            } as any,
            normalizedDatasets.length + extraDatasets.length + index,
            response.labels?.length || 0
          )
        )
      })
    }

    if (resolveOverlayTypeIds('squadAverage').length && props.config.scope?.target === 'athletes') {
      const eligibleDatasets = primaryDatasets.filter(
        (dataset) =>
          Array.isArray(dataset.data) &&
          dataset.data.some((value: any) => value !== null && value !== 0)
      )

      if (eligibleDatasets.length > 1) {
        const average = averageSeries(
          eligibleDatasets.map((dataset) => normalizeNumericSeries(dataset.data))
        )
        extraDatasets.push(
          normalizeDataset(
            {
              label: t.value('chart_squad_average'),
              data: average,
              yAxisID: primaryDatasets[0]?.yAxisID,
              type: 'line',
              pointRadius: 0,
              color: chartLineColor('amber'),
              borderColor: chartLineColor('amber'),
              backgroundColor: 'transparent',
              overlayMeta: { unit: primaryDatasets[0]?.unit }
            } as any,
            normalizedDatasets.length + extraDatasets.length,
            response.labels?.length || 0
          )
        )
      }
    }

    if (settings.showDelta && primaryDatasets.length >= 2) {
      const delta = calculateDelta(
        normalizeNumericSeries(primaryDatasets[0].data),
        normalizeNumericSeries(primaryDatasets[1].data)
      )
      extraDatasets.push(
        normalizeDataset(
          {
            label: t.value('chart_difference'),
            data: delta,
            yAxisID: primaryDatasets[0]?.yAxisID,
            type: 'bar',
            backgroundColor: chartAlpha('gray', 0.4),
            borderColor: chartColors.gray,
            borderWidth: 1,
            overlayMeta: { isDelta: true, unit: primaryDatasets[0]?.unit }
          } as any,
          normalizedDatasets.length + extraDatasets.length,
          response.labels?.length || 0
        )
      )
    }

    if (visualType.value === 'scatter') {
      const shouldShowRegression =
        settings.showRegression || resolveOverlayTypeIds('regressionLine').length > 0

      if (shouldShowRegression) {
        primaryDatasets.forEach((dataset) => {
          const regression = calculateRegression(
            (dataset.data || []).filter(
              (point: any) => point?.x !== undefined && (point?.y ?? null) !== null
            )
          )
          if (!regression.length) return

          extraDatasets.push(
            normalizeDataset(
              {
                label: t.value('chart_trendline', { series: dataset.label }),
                data: regression,
                yAxisID: dataset.yAxisID,
                type: 'line',
                pointRadius: 0,
                showLine: true,
                color: dataset.borderColor || dataset.color || theme.colors.value.chartMuted,
                borderColor: dataset.borderColor || dataset.color || theme.colors.value.chartMuted,
                borderDash: [6, 6],
                backgroundColor: 'transparent',
                overlayMeta: { isRegression: true }
              } as any,
              normalizedDatasets.length + extraDatasets.length,
              response.labels?.length || 0
            )
          )
        })
      }
    } else if (settings.showRegression) {
      primaryDatasets.forEach((dataset) => {
        const points = normalizeNumericSeries(dataset.data)
          .map((y, x) => ({ x, y }))
          .filter((point): point is { x: number; y: number } => point.y !== null)
        const regression = calculateRegression(points)
        if (!regression.length) return

        extraDatasets.push(
          normalizeDataset(
            {
              label: t.value('chart_trend', { series: dataset.label }),
              data: labelsFromRegression(response.labels || [], regression),
              yAxisID: dataset.yAxisID,
              type: 'line',
              pointRadius: 0,
              borderColor: dataset.borderColor,
              borderDash: [6, 6],
              backgroundColor: 'transparent',
              overlayMeta: { isRegression: true, unit: dataset.unit }
            } as any,
            normalizedDatasets.length + extraDatasets.length,
            response.labels?.length || 0
          )
        )
      })
    }

    return {
      datasets: [...normalizedDatasets, ...extraDatasets],
      annotations
    }
  }

  function labelsFromRegression(labels: string[], regression: Array<{ x: number; y: number }>) {
    const values = labels.map<number | null>(() => null)
    for (const { x, y } of regression) {
      if (x < values.length) values[x] = y
    }
    return values
  }

  async function fetchChartResponse(
    endpoint: string,
    requestConfig: Record<string, any>,
    timeRange: { startDate?: string; endDate?: string }
  ) {
    return await ($fetch as (url: string, opts: any) => Promise<ChartResponsePayload>)(endpoint, {
      method: 'POST',
      body: {
        ...requestConfig,
        timeRange,
        overlaySettings: props.config.overlaySettings
      }
    })
  }

  /** Builds the chart again from the last answer, or null while there is none to build from. */
  let redraw: (() => unknown) | null = null

  function buildChart(
    response: ChartResponsePayload,
    previousResponse: ChartResponsePayload | null
  ) {
    const labels = (response?.labels || []).map((label: any) =>
      typeof label === 'string' ? seriesText(label) : label
    )
    // With several athletes a series stands for a person, so its colour must not be the metric's.
    const byMetric = props.config.scope?.target !== 'athletes'
    const taken = byMetric
      ? (props.config.metrics || []).map((metric: any) => metricColors.value[metric.field])
      : []
    const freeColors = seriesColors.value.filter((color) => !taken.includes(color))
    const datasets = (response?.datasets || []).map((ds: WidgetDataset, index: number) => {
      const field = byMetric ? props.config.metrics?.[index]?.field : undefined
      const color = (field && metricColors.value[field]) || ds.color || freeColors.shift()
      return normalizeDataset({ ...ds, color, label: seriesText(ds.label) }, index, labels.length)
    })

    const enhanced = enhanceDatasets(response, datasets, previousResponse)

    const chart = { labels, datasets: enhanced.datasets, annotations: enhanced.annotations }
    chartData.value = chart
    return chart
  }

  async function fetchData(force = false) {
    if (import.meta.server) return

    const timeRange = resolveTimeRange()
    const currentConfigStr = JSON.stringify({ ...props.config, instanceId: undefined, timeRange })
    // While another request runs, or after it failed, the chart is not the one of the last config.
    const isShown = !loading.value && !error.value
    if (!force && isShown && lastFetchedConfig.value === currentConfigStr) return

    const requestId = activeRequestId.value + 1
    activeRequestId.value = requestId
    redraw = null
    loading.value = true
    error.value = null

    // Determine if this is a "refinement" of existing data (same workout & preset)
    const isRefinement =
      chartData.value &&
      lastFetchedConfig.value &&
      (() => {
        try {
          const prev = JSON.parse(lastFetchedConfig.value)
          return (
            prev.analysis?.workoutId === props.config.analysis?.workoutId &&
            prev.explorerPresetId === props.config.explorerPresetId &&
            prev.visualType === props.config.visualType
          )
        } catch {
          return false
        }
      })()

    // If not a refinement, clear existing data to prevent visual mismatch
    if (!isRefinement) {
      chartData.value = null
    }

    if (import.meta.dev) {
      console.debug('[Analytics/BaseWidget] fetch:start', {
        requestId,
        name: props.config?.name,
        endpoint: props.config?.endpoint || '/api/analytics/query',
        visualType: visualType.value,
        workoutId: props.config.analysis?.workoutId,
        presetId: props.config.explorerPresetId,
        isRefinement
      })
    }

    try {
      const endpoint = props.config.endpoint || '/api/analytics/query'
      const { _meta, instanceId, ...savedConfig } = props.config
      const requestConfig = { ...savedConfig, metrics: resolveChartMetrics(savedConfig) }
      const response = await fetchChartResponse(endpoint, requestConfig, timeRange)
      if (requestId !== activeRequestId.value) return

      const previousRange = resolveOverlayTypeIds('previousPeriod').length
        ? resolvePreviousTimeRange(timeRange, resolveChartGrouping(props.config))
        : null
      const previousResponse =
        previousRange && !isHeatmap.value
          ? await fetchChartResponse(endpoint, requestConfig, previousRange)
          : null
      if (requestId !== activeRequestId.value) return

      const overlayEvents = await fetchWellnessEventOverlays(timeRange)
      if (requestId !== activeRequestId.value) return
      wellnessEvents.value = overlayEvents

      if ((!response?.datasets || response.datasets.length === 0) && response?.unsupportedReason) {
        if (import.meta.dev) {
          console.warn('[Analytics/BaseWidget] fetch:unsupported', {
            requestId,
            name: props.config?.name,
            endpoint,
            reason: response.unsupportedReason,
            workoutId: props.config?.analysis?.workoutId,
            presetId: props.config?.explorerPresetId
          })
        }
        error.value = serverText(response.unsupportedReason)
        chartData.value = null
        lastFetchedConfig.value = currentConfigStr
        return
      }

      if (response?.chartType === 'heatmap') {
        chartData.value = response as HeatmapPayload
        lastFetchedConfig.value = currentConfigStr
        if (import.meta.dev) {
          console.debug('[Analytics/BaseWidget] fetch:success', {
            requestId,
            name: props.config?.name,
            chartType: response.chartType,
            points: response.matrix?.length || 0
          })
        }
        return
      }

      if (previousRange && previousResponse?.datasets) {
        const { labels } = previousResponse
        previousResponse.datasets = previousResponse.datasets.map((dataset) => ({
          ...dataset,
          data: alignPreviousPeriod(
            dataset.data,
            { labels, startDate: previousRange.startDate },
            { labels: response.labels, startDate: timeRange.startDate },
            resolveChartGrouping(props.config)
          )
        }))
      }

      const { labels, datasets } = buildChart(response, previousResponse)
      redraw = () => buildChart(response, previousResponse)
      lastFetchedConfig.value = currentConfigStr
      if (import.meta.dev) {
        console.debug('[Analytics/BaseWidget] fetch:success', {
          requestId,
          name: props.config?.name,
          labels: labels.length,
          datasets: datasets.length,
          visualType: visualType.value
        })
      }
    } catch (e: any) {
      if (requestId !== activeRequestId.value) return
      if (import.meta.dev) {
        console.error('[Analytics/BaseWidget] fetch:error', {
          requestId,
          name: props.config?.name,
          endpoint: props.config?.endpoint || '/api/analytics/query',
          message: errorText(e) || e
        })
      }
      error.value = errorText(e) || t.value('chart_load_failed')
      wellnessEvents.value = []
    } finally {
      if (requestId === activeRequestId.value) {
        loading.value = false
      }
    }
  }

  watch(localDay, () => {
    if (props.config.timeRange?.type !== 'fixed') void fetchData()
  })
  watch(
    () => props.config,
    () => fetchData(),
    { deep: true }
  )

  // Workouts deleted or changed elsewhere: fetch again, a hidden tab only once it is seen again
  const visibility = useDocumentVisibility()
  let isStale = false
  function refreshIfStale() {
    if (!isStale || visibility.value !== 'visible') return
    isStale = false
    void fetchData(true)
  }
  useActivityRealtime(() => {
    isStale = true
    refreshIfStale()
  })
  watch(visibility, refreshIfStale)
  // Series labels are built when the data arrives, so a new language needs a new build
  watch(
    () => t.value('chart_squad_average'),
    () => {
      lastFetchedConfig.value = null
      void fetchData()
    }
  )
  // The colours are written into the chart data, so light and dark need a new build too
  watch(
    () => chartColors.blue,
    () => redraw?.()
  )
  onMounted(() => fetchData())
</script>

<template>
  <div class="base-widget relative h-full w-full min-h-[250px]">
    <div
      v-if="loading"
      class="absolute inset-0 z-[10] flex items-center justify-center rounded-xl bg-default backdrop-blur-[1px] transition-opacity duration-300"
      :class="chartData ? 'opacity-100' : 'opacity-100 bg-default'"
    >
      <UIcon name="i-ph-circle-notch-bold" class="h-8 w-8 animate-spin text-primary" />
    </div>

    <div v-if="error" class="flex h-full flex-col items-center justify-center p-4 text-center">
      <UIcon name="i-ph-warning-bold" class="mb-2 h-8 w-8 text-error" />
      <p class="text-sm font-semibold text-error">{{ error }}</p>
      <UButton
        color="neutral"
        variant="link"
        size="xs"
        @click="
          () => {
            void fetchData()
          }
        "
        >{{ tc('retry') }}</UButton
      >
    </div>

    <div v-else-if="hasNoPoints" class="flex h-full items-center justify-center">
      <UiEmptyState
        flat
        icon="i-ph-chart-line-bold"
        :title="t('chart_no_data_title')"
        :description="config.analysis || config.comparison ? undefined : t('chart_no_data_hint')"
      />
    </div>

    <template v-else-if="chartData">
      <HeatmapGrid v-if="isHeatmap" :data="chartData" :mode="config.presetOptions?.mode" />

      <DensityHeatmap v-else-if="isDensityHeatmap" :data="chartData" :config="config" />

      <MapRenderer v-else-if="isMap" :data="chartData" :config="config" />

      <ChartRenderer
        v-else
        :key="`${visualType}-${config.instanceId || config.explorerPresetId || config.name}`"
        :data="chartData"
        :config="config"
        :visual-type="visualType"
        :axis-units="axisUnits"
        :wellness-events="wellnessEvents"
      />
    </template>
  </div>
</template>
