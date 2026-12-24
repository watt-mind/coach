<template>
  <section class="rounded-xl border border-default bg-default px-4 py-3 sm:px-5">
    <h2 class="sr-only">{{ t('dashboard_season_timeline') }}</h2>
    <div class="relative flex gap-0.5">
      <button
        v-for="block in blocks"
        :key="block.id"
        type="button"
        class="min-w-0 rounded-md pb-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
        :style="{ flex: block.durationWeeks }"
        :aria-pressed="selectedId === block.id"
        :title="`${block.name} · ${t('dashboard_weeks_count', { count: block.durationWeeks })}`"
        @click="emit('select', block.id)"
      >
        <span
          class="block truncate text-sm"
          :class="selectedId === block.id ? 'font-semibold text-highlighted' : 'text-muted'"
        >
          {{ block.name }}
        </span>
        <span
          class="mt-1 block h-2 rounded-full"
          :class="selectedId === block.id ? '' : 'opacity-40'"
          :style="{ backgroundColor: phaseColor(block.type) }"
        />
      </button>
      <span
        v-for="marker in markers"
        :key="marker.id"
        class="pointer-events-auto absolute bottom-0.5 size-3 -translate-x-1/2 rounded-full border-2 border-(--ui-bg) bg-data-amber"
        :style="{ left: `${marker.position}%` }"
        :title="marker.title"
        role="img"
        :aria-label="marker.title"
      />
      <span
        v-if="todayPosition !== null"
        class="pointer-events-none absolute bottom-0 h-4 w-0.5 -translate-x-1/2 rounded-full bg-inverted"
        :style="{ left: `${todayPosition}%` }"
      />
    </div>
    <div class="mt-1 flex justify-between gap-3 text-sm text-muted">
      <span class="shrink-0 tabular-nums">
        {{
          currentWeek
            ? t('dashboard_today_week', { week: currentWeek, total: totalWeeks })
            : t('dashboard_weeks_total', { count: totalWeeks })
        }}
      </span>
      <span v-if="countdown" class="min-w-0 truncate text-right">{{ countdown }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { chartColors } from '~/utils/chart-colors'

  const props = defineProps<{ plan: any; selectedId: string | null }>()
  const emit = defineEmits<{ select: [blockId: string] }>()

  const { t } = useTranslate('plans')
  const { getUserLocalDate } = useFormat()

  const DAY = 24 * 3600 * 1000

  const blocks = computed<any[]>(() => props.plan.blocks ?? [])
  const totalWeeks = computed(() =>
    blocks.value.reduce((total, block) => total + block.durationWeeks, 0)
  )
  const planStart = computed(() => {
    const start = props.plan.startDate || blocks.value[0]?.startDate
    return start ? new Date(start).getTime() : null
  })

  /** Where a date lies on the strip, in percent, or null when it is outside the plan. */
  function positionOf(time: number) {
    if (planStart.value === null || !totalWeeks.value) return null
    const share = (time - planStart.value) / (totalWeeks.value * 7 * DAY)
    return share >= 0 && share <= 1 ? share * 100 : null
  }

  const todayPosition = computed(() => positionOf(getUserLocalDate().getTime()))
  const currentWeek = computed(() =>
    todayPosition.value === null
      ? null
      : Math.min(totalWeeks.value, Math.floor((todayPosition.value / 100) * totalWeeks.value) + 1)
  )

  const events = computed<any[]>(() => props.plan.goal?.events ?? [])
  const markers = computed(() =>
    events.value
      .map((event) => ({ ...event, position: positionOf(new Date(event.date).getTime()) }))
      .filter((event) => event.position !== null)
  )

  const countdown = computed(() => {
    const today = getUserLocalDate().getTime()
    const upcoming = events.value
      .filter((event) => new Date(event.date).getTime() >= today)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())[0]
    const date = upcoming?.date || props.plan.targetDate
    if (!date) return null
    const days = Math.round((new Date(date).getTime() - today) / DAY)
    if (days < 0) return null
    return t.value('dashboard_countdown', {
      name: upcoming?.title || t.value('dashboard_goal_date'),
      days
    })
  })

  function phaseColor(type: string) {
    const colors: Record<string, string> = {
      PREP: chartColors.gray,
      BASE: chartColors.blue,
      BUILD: chartColors.amber,
      PEAK: chartColors.red,
      RACE: chartColors.purple,
      TRANSITION: chartColors.green
    }
    return colors[type] || chartColors.green
  }
</script>
