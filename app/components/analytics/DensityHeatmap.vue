<template>
  <div class="relative h-full w-full p-2 sm:p-4 flex flex-col gap-2 overflow-hidden">
    <div class="flex items-center justify-between px-2">
      <div class="text-xs font-medium text-muted">
        {{ presetText(config.name) || t('density_title') }}
      </div>
      <div class="flex items-center gap-4 text-2xs font-semibold text-muted">
        <div class="flex items-center gap-1.5">
          <div class="h-2 w-2 rounded-full bg-data-blue" />
          {{ t('density_low') }}
        </div>
        <div class="flex items-center gap-1.5">
          <div class="h-2 w-2 rounded-full bg-data-red" />
          {{ t('density_high') }}
        </div>
      </div>
    </div>

    <div v-if="isEmpty" class="flex flex-1 min-h-0 items-center justify-center">
      <UiEmptyState
        flat
        icon="i-ph-chart-scatter-bold"
        :title="t('chart_no_data_title')"
        :description="t(emptyHintKey)"
      />
    </div>

    <div
      v-else
      class="relative flex-1 min-h-0 bg-muted rounded-xl border border-default overflow-hidden"
    >
      <!-- Y-Axis (Power) -->
      <div
        class="absolute left-0 top-0 bottom-8 w-12 flex flex-col justify-between py-2 text-2xs font-semibold text-muted z-10 bg-default border-r border-default"
      >
        <div v-for="tick in yTicks" :key="tick" class="px-1 text-right truncate">
          {{ tick }}
        </div>
      </div>

      <!-- Main Grid Area -->
      <div ref="containerRef" class="absolute left-12 right-0 top-0 bottom-8 overflow-hidden">
        <canvas ref="canvasRef" class="w-full h-full" role="img" :aria-label="canvasLabel" />
      </div>

      <!-- X-Axis (Cadence) -->
      <div
        class="absolute left-12 right-0 bottom-0 h-8 flex justify-between px-4 items-center text-2xs font-semibold text-muted z-10 bg-default border-t border-default"
      >
        <div v-for="tick in xTicks" :key="tick">
          {{ tick }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors, type ChartColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{
    data: any
    config: any
  }>()

  const { t } = useTranslate('analytics')
  const { presetText } = usePresetText()
  const containerRef = ref<HTMLElement | null>(null)
  const canvasRef = ref<HTMLCanvasElement | null>(null)
  const theme = useTheme()

  const MAX_TICKS = 6

  function thinLabels(labels: string[]): string[] {
    if (labels.length <= MAX_TICKS) return labels
    const step = Math.ceil(labels.length / MAX_TICKS)
    return labels.filter((_, i) => i % step === 0 || i === labels.length - 1)
  }

  const isEmpty = computed(() => !props.data?.matrix?.length)

  const emptyHintKey = computed(() => {
    const xField = props.config.analysis?.xField || 'cadence'
    return `density_empty_${xField}`
  })

  const xTicks = computed(() => thinLabels(props.data?.xLabels || []))
  const yTicks = computed(() => thinLabels([...(props.data?.yLabels || [])].reverse()))

  const canvasLabel = computed(() => {
    const range = (ticks: string[]) =>
      t.value({
        key: 'chart_range',
        ns: 'a11y',
        params: { from: ticks[0] ?? '', to: ticks[ticks.length - 1] ?? '' }
      })
    return [
      presetText(props.config.name) || t.value('density_title'),
      range(xTicks.value),
      range(yTicks.value)
    ]
      .filter(Boolean)
      .join('. ')
  })

  function renderHeatmap() {
    if (import.meta.server) return
    const canvas = canvasRef.value
    const container = containerRef.value
    if (!canvas || !container || !props.data?.matrix) return

    const dpr = window.devicePixelRatio || 1
    const rect = container.getBoundingClientRect()

    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(dpr, dpr)

    const matrix = props.data.matrix
    const rows = props.data.yLabels.length
    const cols = props.data.xLabels.length

    if (rows === 0 || cols === 0) return

    const cellW = rect.width / cols
    const cellH = rect.height / rows

    // Find max value for normalization
    const values = matrix.map((p: any) => p.value || 0)
    const max = Math.max(...values, 1)

    ctx.clearRect(0, 0, rect.width, rect.height)

    // Render cells
    matrix.forEach((point: any) => {
      const { xIndex: col, yIndex: row } = point
      if (!point.value) return

      const intensity = point.value / max
      const color: ChartColor = intensity < 0.34 ? 'blue' : intensity < 0.67 ? 'purple' : 'red'
      ctx.fillStyle = chartAlpha(color, 0.2 + intensity * 0.8)

      // Invert row because Y axis goes bottom-up visually
      const drawRow = rows - 1 - row

      ctx.fillRect(col * cellW + 0.5, drawRow * cellH + 0.5, cellW - 1, cellH - 1)
    })

    // Quadrant dividers + labels
    const midX = rect.width / 2
    const midY = rect.height / 2

    ctx.save()
    ctx.strokeStyle = chartAlpha('gray', 0.3)
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(midX, 0)
    ctx.lineTo(midX, rect.height)
    ctx.moveTo(0, midY)
    ctx.lineTo(rect.width, midY)
    ctx.stroke()
    ctx.setLineDash([])

    ctx.font = '600 12px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = chartAlpha('gray', 0.9)

    const xField = props.data?.meta?.xField || 'cadence'
    const isGrade = xField === 'grade'

    // Watts are not torque: the same power takes twice the force at half the cadence.
    const force = props.data?.meta?.yField === 'torque' ? 'torque' : 'power'

    const quadrants = isGrade
      ? [
          { x: midX / 2, y: midY / 2, label: t.value('density_low_grade_high_power') },
          { x: midX + midX / 2, y: midY / 2, label: t.value('density_high_grade_high_power') },
          { x: midX / 2, y: midY + midY / 2, label: t.value('density_low_grade_low_power') },
          { x: midX + midX / 2, y: midY + midY / 2, label: t.value('density_high_grade_low_power') }
        ]
      : [
          { x: midX / 2, y: midY / 2, label: t.value(`density_high_${force}_low_cadence`) },
          {
            x: midX + midX / 2,
            y: midY / 2,
            label: t.value(`density_high_${force}_high_cadence`)
          },
          { x: midX / 2, y: midY + midY / 2, label: t.value(`density_low_${force}_low_cadence`) },
          {
            x: midX + midX / 2,
            y: midY + midY / 2,
            label: t.value(`density_low_${force}_high_cadence`)
          }
        ]

    quadrants.forEach(({ x, y, label }) => {
      ctx.fillText(label, x, y, midX - 8)
    })

    ctx.restore()
  }

  onMounted(() => {
    renderHeatmap()
    window.addEventListener('resize', renderHeatmap)
  })

  onUnmounted(() => {
    window.removeEventListener('resize', renderHeatmap)
  })

  watch(() => props.data, renderHeatmap, { deep: true, flush: 'post' })
  // The canvas has to be drawn again when the language or the colours change
  watch([t, () => chartColors.blue], renderHeatmap)
</script>
