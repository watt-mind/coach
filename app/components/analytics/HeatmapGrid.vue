<script setup lang="ts">
  import { chartAlpha } from '~/utils/chart-colors'
  interface HeatmapPoint {
    x: string
    y: string
    value: number | null
  }

  interface HeatmapPayload {
    chartType: 'heatmap'
    xLabels: string[]
    yLabels: string[]
    /** What `matrix[].y` refers to; the labels themselves when absent. */
    yKeys?: string[]
    matrix: HeatmapPoint[]
    valueLabel?: string
  }

  const props = defineProps<{
    data: HeatmapPayload
    mode?: string
  }>()
  const { formatLocalizedDate } = useLocalizedDate()

  const heatmapMatrix = computed(() => {
    return new Map(
      (props.data.matrix as HeatmapPoint[]).map((point) => [`${point.y}::${point.x}`, point.value])
    )
  })

  const rows = computed(() =>
    props.data.yLabels.map((name, index) => ({ key: props.data.yKeys?.[index] ?? name, name }))
  )

  function heatmapColor(value: number | null) {
    if (value === null || Number.isNaN(value)) {
      return chartAlpha('gray', 0.08)
    }

    const intensity = Math.max(0.12, Math.min(1, Math.abs(value) / 100))

    if (props.mode === 'fatigue') {
      if (value >= 10) return chartAlpha('green', intensity)
      if (value >= -10) return chartAlpha('amber', intensity)
      return chartAlpha('red', intensity)
    }

    if (value >= 80) return chartAlpha('green', intensity)
    if (value >= 60) return chartAlpha('blue', intensity)
    if (value >= 40) return chartAlpha('amber', intensity)
    return chartAlpha('red', intensity)
  }
</script>

<template>
  <div
    class="h-full overflow-auto rounded-none border-0 bg-transparent p-2 sm:rounded-xl sm:border sm:border-default sm:bg-default sm:p-4"
  >
    <div class="min-w-max space-y-2">
      <div
        class="grid gap-2"
        :style="{
          gridTemplateColumns: `180px repeat(${data.xLabels.length}, minmax(48px, 1fr))`
        }"
      >
        <div />
        <div
          v-for="label in data.xLabels"
          :key="label"
          class="text-center text-xs font-medium text-muted"
        >
          {{ formatLocalizedDate(label, { month: 'short', day: 'numeric', timeZone: 'UTC' }) }}
        </div>
      </div>

      <div
        v-for="athlete in rows"
        :key="athlete.key"
        class="grid items-center gap-2"
        :style="{
          gridTemplateColumns: `180px repeat(${data.xLabels.length}, minmax(48px, 1fr))`
        }"
      >
        <div class="truncate pr-3 text-sm font-semibold text-highlighted">
          {{ athlete.name }}
        </div>
        <div
          v-for="label in data.xLabels"
          :key="`${athlete.key}-${label}`"
          role="img"
          :aria-label="`${athlete.name}, ${label}: ${heatmapMatrix.get(`${athlete.key}::${label}`) ?? '—'}`"
          class="flex h-12 items-center justify-center rounded-xl border border-default text-xs font-semibold text-highlighted"
          :style="{
            backgroundColor: heatmapColor(heatmapMatrix.get(`${athlete.key}::${label}`) ?? null)
          }"
        >
          {{ heatmapMatrix.get(`${athlete.key}::${label}`) ?? '—' }}
        </div>
      </div>
    </div>
  </div>
</template>
