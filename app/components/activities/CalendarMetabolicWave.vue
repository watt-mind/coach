<template>
  <div
    class="grid grid-cols-[100px_repeat(7,minmax(130px,1fr))] gap-px bg-accented border-t border-default"
  >
    <!-- Summary Column Placeholder -->
    <div
      class="bg-muted p-2 flex flex-col items-center justify-center text-xs text-muted font-medium space-y-1"
    >
      <div>{{ t('metabolic_title') }}</div>
      <div class="flex flex-col gap-1 items-start scale-75 origin-left">
        <div class="flex items-center gap-1">
          <span class="w-2 h-0.5 bg-data-blue rounded-full"></span>
          <span class="text-2xs text-muted">{{ t('metabolic_actual') }}</span>
        </div>
        <div class="flex items-center gap-1">
          <span class="w-2 h-0.5 border-t border-accented border-dashed"></span>
          <span class="text-2xs text-muted">{{ t('metabolic_plan') }}</span>
        </div>
      </div>
    </div>

    <!-- Daily Sparklines -->
    <div
      v-for="(day, index) in week"
      :key="day.date.toISOString()"
      class="relative h-16 bg-default overflow-hidden"
    >
      <svg
        v-if="getDayPoints(day.date).length > 0"
        class="absolute inset-0 w-full h-full"
        preserveAspectRatio="none"
        viewBox="0 0 100 100"
        role="img"
        :aria-label="dayDescription(day.date)"
      >
        <defs>
          <linearGradient :id="`wave-gradient-${weekIndex}-${index}`" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stop-color="var(--color-data-blue)" stop-opacity="0.2" />
            <stop offset="100%" stop-color="var(--color-data-blue)" stop-opacity="0" />
          </linearGradient>
        </defs>

        <path
          :d="generatePath(getDayPoints(day.date), true)"
          :fill="`url(#wave-gradient-${weekIndex}-${index})`"
        />

        <path
          v-if="showPastLine(day.date)"
          :d="generatePath(getDayPoints(day.date), false, false, true)"
          fill="none"
          stroke="var(--color-data-blue)"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />

        <!-- Dashed Future Line (if applicable) -->
        <path
          v-if="showFutureLine(day.date)"
          :d="generatePath(getDayPoints(day.date), false, true, false)"
          fill="none"
          stroke="var(--color-data-gray)"
          stroke-width="1.5"
          stroke-dasharray="3,3"
          stroke-linecap="round"
        />
      </svg>

      <!-- Ending Value Label -->
      <div
        v-if="getDayPoints(day.date).length"
        class="absolute bottom-1 right-1 text-2xs font-semibold text-dimmed"
      >
        {{ getDayPoints(day.date)[getDayPoints(day.date).length - 1]?.level }}%
      </div>

      <!-- Loading State -->
      <div
        v-if="props.loading"
        class="absolute inset-0 flex items-center justify-center bg-default z-10"
      >
        <UIcon name="i-ph-circle-notch-bold" class="w-3 h-3 animate-spin text-dimmed" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { format } from 'date-fns'
  import type { EnergyPoint } from '~/types/nutrition'

  const { t } = useTranslate('activities')
  const { t: ta } = useTranslate('a11y')
  const { formatDateUTC } = useFormat()
  export type WavePoint = EnergyPoint & {
    dateKey?: string
    dataType?: 'historical' | 'current' | 'future'
  }

  const props = defineProps<{
    week: any[]
    weekIndex: number
    points?: WavePoint[]
    loading?: boolean
  }>()

  const pointsByDay = computed(() => {
    const map: Record<string, WavePoint[]> = {}
    const points = props.points || []
    points.forEach((p) => {
      const dateKey = p.dateKey
      if (!dateKey) return

      if (!map[dateKey]) map[dateKey] = []
      map[dateKey].push(p)
    })
    return map
  })

  function dayDescription(date: Date) {
    const points = getDayPoints(date)
    const range = ta.value('chart_range', {
      from: `${Math.round(points[0]?.level ?? 0)}%`,
      to: `${Math.round(points.at(-1)?.level ?? 0)}%`
    })
    return `${t.value('metabolic_title')}, ${formatDateUTC(date, 'PPPP')}: ${range}`
  }

  type DayPoint = WavePoint & { x: number }

  /** Places each reading by the time elapsed in its local day, which can be 23 or 25 hours long. */
  function normalizeDayPoints(points: WavePoint[]): DayPoint[] {
    const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp)
    const first = sorted[0]
    if (!first) return []

    const dayStart = first.timestamp - (pointMinutes(first.time) ?? 0) * 60000
    // The next midnight closes the day and is not drawn.
    const last = sorted[sorted.length - 1]!
    const nextMidnight = sorted.length > 1 && pointMinutes(last.time) === 0 ? sorted.pop() : null
    const dayLength = nextMidnight ? nextMidnight.timestamp - dayStart : 24 * 60 * 60 * 1000

    return sorted.map((p) => ({
      ...p,
      x: Math.max(0, Math.min(100, ((p.timestamp - dayStart) / dayLength) * 100))
    }))
  }

  function getDayPoints(date: Date): DayPoint[] {
    const key = date.toISOString().split('T')[0]
    if (!key) return []
    return normalizeDayPoints(pointsByDay.value[key] || [])
  }

  function getDayDataType(date: Date): 'historical' | 'current' | 'future' | null {
    const points = getDayPoints(date)
    if (!points.length) return null
    return points[0]?.dataType || null
  }

  function pointMinutes(time: string | undefined): number | null {
    const match = /^(\d{1,2}):(\d{2})$/.exec((time || '').trim())
    if (!match) return null
    const hh = Number(match[1])
    const mm = Number(match[2])
    if (Number.isNaN(hh) || Number.isNaN(mm)) return null
    return hh * 60 + mm
  }

  function isFuturePointForRender(point: WavePoint, dayType: 'historical' | 'current' | 'future') {
    if (dayType === 'historical') return false
    if (dayType === 'future') return true

    // Timestamps, as the browser's clock time can differ from the athlete's.
    return point.timestamp > Date.now()
  }

  function showPastLine(date: Date): boolean {
    const dataType = getDayDataType(date)
    if (dataType === 'future') return false
    if (dataType === 'historical') return true
    return getDayPoints(date).some((p) => !isFuturePointForRender(p, 'current'))
  }

  function showFutureLine(date: Date): boolean {
    const dataType = getDayDataType(date)
    if (dataType === 'historical') return false
    if (dataType === 'future') return true
    return getDayPoints(date).some((p) => isFuturePointForRender(p, 'current'))
  }

  // Generate SVG Path
  // Normalize X (local midnight -> next local midnight) to 0-100
  // Normalize Y (0-100%) to 100-0
  function generatePath(
    points: DayPoint[],
    isArea: boolean,
    onlyFuture: boolean = false,
    onlyPast: boolean = false
  ) {
    if (!points.length) return ''

    const dayType = points[0]?.dataType || 'current'
    const filteredPoints = points
      .filter((p) => {
        const future = isFuturePointForRender(p, dayType as 'historical' | 'current' | 'future')
        if (onlyFuture) return future
        if (onlyPast) return !future
        return true
      })
      .slice()

    if (filteredPoints.length === 0) return ''

    const coords = filteredPoints.map((p) => `${p.x.toFixed(1)},${(100 - p.level).toFixed(1)}`)

    let d = `M ${coords.join(' L ')}`

    if (isArea) {
      // Close the loop for area fill
      const lastX = coords[coords.length - 1]?.split(',')[0] || '100'
      const firstX = coords[0]?.split(',')[0] || '0'
      d += ` L ${lastX},100 L ${firstX},100 Z`
    }

    return d
  }
</script>
