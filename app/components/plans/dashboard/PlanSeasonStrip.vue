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
    <p v-if="endsBeforeGoal" class="mt-1 text-sm text-muted">
      {{ t('dashboard_ends_before_goal') }}
    </p>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { chartColors } from '~/utils/chart-colors'
  import { formatStoredDay } from '~/composables/useFormat'
  import { calendarDaysBetween, eventLastDay, isMultiDayEventRunning } from '~~/shared/event-dates'

  const props = defineProps<{ plan: any; selectedId: string | null }>()
  const emit = defineEmits<{ select: [blockId: string] }>()

  const { t } = useTranslate('plans')
  const { t: tEvents } = useTranslate('events')
  const { timezone } = useFormat()
  const { dayKey: today } = useAthleteDay()

  const DAY = 24 * 3600 * 1000

  const blocks = computed<any[]>(() => props.plan.blocks ?? [])
  const totalWeeks = computed(() =>
    blocks.value.reduce((total, block) => total + block.durationWeeks, 0)
  )
  const planStart = computed(() => {
    const start = props.plan.startDate || blocks.value[0]?.startDate
    return start ? Date.parse(formatStoredDay(start, timezone.value, 'yyyy-MM-dd')) : null
  })

  /** Where a date lies on the strip, in percent, or null when it is outside the plan. */
  function positionOf(time: number) {
    if (planStart.value === null || !totalWeeks.value) return null
    const share = (time - planStart.value) / (totalWeeks.value * 7 * DAY)
    return share >= 0 && share <= 1 ? share * 100 : null
  }

  const todayPosition = computed(() => {
    const position = positionOf(Date.parse(today.value))
    return position === 100 ? null : position
  })
  // Counted in whole days: a share of the strip can round a week's first day into the week before.
  const currentWeek = computed(() => {
    if (todayPosition.value === null) return null
    const days = Math.floor((Date.parse(today.value) - planStart.value!) / DAY)
    return Math.min(totalWeeks.value, Math.floor(days / 7) + 1)
  })

  const events = computed<any[]>(() => props.plan.goal?.events ?? [])
  const markers = computed(() =>
    events.value
      .map((event) => ({ ...event, position: positionOf(new Date(event.date).getTime()) }))
      .filter((event) => event.position !== null)
  )

  const endsBeforeGoal = computed(() => {
    const { targetDate } = props.plan
    if (!targetDate || planStart.value === null || !totalWeeks.value) return false
    const target = formatStoredDay(targetDate, timezone.value, 'yyyy-MM-dd')
    // A plan of a number of weeks has its target on the day after its last one.
    const isEventDay = events.value.some((event) => eventLastDay(event) === target)
    const days = (Date.parse(target) - planStart.value) / DAY
    return days >= totalWeeks.value * 7 + (isEventDay ? 0 : 1)
  })

  const countdown = computed(() => {
    const upcoming = events.value
      .filter((event) => eventLastDay(event) >= today.value)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())[0]
    if (upcoming && isMultiDayEventRunning(upcoming, today.value))
      return `${upcoming.title} · ${tEvents.value('table_running')}`

    const { targetDate } = props.plan
    const date =
      upcoming?.date || (targetDate && formatStoredDay(targetDate, timezone.value, 'yyyy-MM-dd'))
    if (!date) return null
    const days = calendarDaysBetween(today.value, date)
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
