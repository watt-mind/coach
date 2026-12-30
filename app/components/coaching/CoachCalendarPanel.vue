<template>
  <section class="flex min-h-0 flex-col rounded-xl border border-default bg-default">
    <div class="border-b border-default px-4 py-4">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <div
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-default bg-muted"
          >
            <UAvatar
              :src="athlete?.image"
              :alt="athlete?.name || t('team_role_athlete')"
              size="md"
            />
          </div>

          <div class="min-w-0 flex-1">
            <div class="mb-1 text-xs font-medium text-muted">
              {{ t('team_role_athlete') }}
            </div>
            <USelectMenu
              :model-value="selectedAthleteId ?? undefined"
              value-key="value"
              :items="athleteOptions"
              :placeholder="placeholder || t('calendar_choose_athlete')"
              :aria-label="t('calendar_choose_athlete')"
              size="lg"
              class="w-full"
              :ui="selectMenuUi"
              @update:model-value="$emit('select-athlete', $event)"
            />
          </div>
        </div>

        <UBadge
          v-if="showDateLabel"
          color="neutral"
          variant="soft"
          class="hidden shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold sm:inline-flex"
        >
          {{ currentLabel }}
        </UBadge>
      </div>
    </div>

    <div v-if="!athlete" class="flex-1 p-6 text-center text-sm text-muted">
      {{ t('calendar_lane_empty') }}
    </div>

    <div v-else-if="loading" class="flex-1 p-6 space-y-4">
      <USkeleton class="h-24 w-full" />
      <USkeleton class="h-24 w-full" />
      <USkeleton class="h-24 w-full" />
    </div>

    <div v-else-if="error" class="flex-1 p-6">
      <UAlert
        color="error"
        :title="t('calendar_lane_failed_title')"
        :description="serverError(error) || t('calendar_lane_failed_desc')"
      />
    </div>

    <div v-else class="flex-1 overflow-auto p-4">
      <!-- Phones list the days; wider screens show columns that keep their width and scroll. -->
      <div
        v-if="viewMode === 'week-board'"
        class="grid grid-cols-1 gap-2 sm:min-w-[67.5rem] sm:grid-cols-7 sm:gap-3"
      >
        <div v-for="day in weekDays" :key="day.date.toISOString()" class="min-w-0">
          <CoachCalendarDayCard
            :athlete-id="athlete.id"
            :date="day.date"
            :activities="day.activities"
            :readiness-score="day.readinessScore"
            :day-summary="day.daySummary"
            :is-today="day.isToday"
            :is-drag-target="dragTargetDateKey === day.key"
            :copy-targets="copyTargets"
            @activity-click="$emit('activity-click', athlete.id, $event)"
            @compare-activity="$emit('compare-activity', athlete.id, $event)"
            @copy-activity="(target, activity) => copyToAthlete(target, activity, day.date)"
            @dragover="dragTargetDateKey = day.key"
            @drop="onDrop(day.date, $event)"
          />
        </div>
      </div>

      <div v-else class="grid grid-cols-1 gap-2 sm:min-w-[67.5rem] sm:grid-cols-7 sm:gap-3">
        <div
          v-for="cell in monthDays"
          :key="cell.key"
          :class="cell.isCurrentMonth ? '' : 'opacity-45 max-sm:hidden'"
        >
          <CoachCalendarDayCard
            :athlete-id="athlete.id"
            :date="cell.date"
            :activities="cell.activities"
            :readiness-score="cell.readinessScore"
            :day-summary="cell.daySummary"
            :compact="true"
            :is-today="cell.isToday"
            :is-drag-target="dragTargetDateKey === cell.key"
            :copy-targets="copyTargets"
            @activity-click="$emit('activity-click', athlete.id, $event)"
            @compare-activity="$emit('compare-activity', athlete.id, $event)"
            @copy-activity="(target, activity) => copyToAthlete(target, activity, cell.date)"
            @dragover="dragTargetDateKey = cell.key"
            @drop="onDrop(cell.date, $event)"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useIntervalFn, useNow } from '@vueuse/core'
  import { dashboardDay } from '~/utils/dashboard-render'
  import { useTranslate } from '@tolgee/vue'
  import type { CalendarActivity } from '~/types/calendar'
  import CoachCalendarDayCard from '~/components/coaching/CoachCalendarDayCard.vue'

  const props = defineProps<{
    athlete: any | null
    athleteOptions: Array<{ label: string; value: string; avatar?: { src: string; alt: string } }>
    copyOptions?: Array<{ label: string; value: string }>
    selectedAthleteId: string | null
    placeholder?: string
    /** Only where the panel's period can differ from the toolbar's. */
    showDateLabel?: boolean
    viewMode: 'week-board' | 'month-grid'
    currentDate: Date
    data: {
      activities: CalendarActivity[]
      wellnessByDate?: Record<string, any>
      daySummaries?: Record<string, any>
    } | null
    loading?: boolean
    error?: any
  }>()

  const emit = defineEmits<{
    'select-athlete': [athleteId: string | null]
    scheduleTemplate: [payload: { athleteId: string; template: any; date: Date }]
    movePlannedWorkout: [
      payload: {
        athleteId: string
        workoutId: string
        date: Date
        sourceDate?: string
        isNote?: boolean
      }
    ]
    duplicatePlannedWorkout: [
      payload: {
        sourceAthleteId: string
        targetAthleteId: string
        workoutId: string
        date: Date
      }
    ]
    'activity-click': [athleteId: string, activity: CalendarActivity]
    'compare-activity': [athleteId: string, activity: CalendarActivity]
  }>()

  const { formatDateUTC } = useFormat()
  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 60_000) })
  const athleteToday = computed(() => dashboardDay(props.athlete?.timezone, now.value.getTime()))
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()
  const { t } = useTranslate('coaching')
  const { serverError } = useServerMessage()
  const dragTargetDateKey = ref<string | null>(null)
  const selectMenuUi = {
    base: 'min-h-11 rounded-lg bg-transparent ps-0 pe-8 text-base font-semibold text-highlighted shadow-none ring-0',
    content: 'min-w-[20rem]'
  }

  const currentLabel = computed(() =>
    props.viewMode === 'week-board'
      ? formatLocalizedDateRange(props.currentDate, addDays(props.currentDate, 6), {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : formatLocalizedDate(props.currentDate, {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        })
  )

  function addDays(date: Date, days: number) {
    const next = new Date(date)
    next.setUTCDate(next.getUTCDate() + days)
    return next
  }

  function dateKey(date: Date) {
    return formatDateUTC(date, 'yyyy-MM-dd')
  }

  function getActivitiesForDate(date: Date) {
    const key = dateKey(date)
    return (props.data?.activities || []).filter((activity) => {
      if (activity.source === 'wellness') return false
      if (activity.dateKey) return activity.dateKey === key
      const base =
        typeof activity.date === 'string' ? activity.date : new Date(activity.date).toISOString()
      return formatDateUTC(base, 'yyyy-MM-dd') === key
    })
  }

  function buildDay(date: Date, isCurrentMonth = true) {
    const key = dateKey(date)
    return {
      key,
      date,
      isCurrentMonth,
      isToday: key === athleteToday.value,
      activities: getActivitiesForDate(date),
      readinessScore:
        props.data?.daySummaries?.[key]?.readinessScore ??
        props.data?.wellnessByDate?.[key]?.recoveryScore ??
        null,
      daySummary: props.data?.daySummaries?.[key] ?? null
    }
  }

  const weekDays = computed(() =>
    Array.from({ length: 7 }, (_, index) => buildDay(addDays(props.currentDate, index)))
  )

  const monthDays = computed(() => {
    const monthStart = new Date(
      Date.UTC(props.currentDate.getUTCFullYear(), props.currentDate.getUTCMonth(), 1)
    )
    const startDay = monthStart.getUTCDay()
    const diffToMonday = startDay === 0 ? -6 : 1 - startDay
    const start = addDays(monthStart, diffToMonday)
    return Array.from({ length: 42 }, (_, index) => {
      const date = addDays(start, index)
      return buildDay(date, date.getUTCMonth() === props.currentDate.getUTCMonth())
    })
  })

  const copyTargets = computed(() =>
    (props.copyOptions ?? props.athleteOptions).filter(
      (option) => option.value !== props.athlete?.id
    )
  )

  // Dragging onto another athlete's calendar copies the workout; this does the same.
  function copyToAthlete(targetAthleteId: string, activity: CalendarActivity, date: Date) {
    if (!props.athlete?.id) return
    emit('duplicatePlannedWorkout', {
      sourceAthleteId: props.athlete.id,
      targetAthleteId,
      workoutId: activity.id,
      date
    })
  }

  function onDrop(date: Date, event: DragEvent) {
    dragTargetDateKey.value = null
    if (!props.athlete?.id) return
    const raw = event.dataTransfer?.getData('application/json')
    if (!raw) return

    let parsed: any
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }

    if (parsed.template) {
      emit('scheduleTemplate', {
        athleteId: props.athlete.id,
        template: parsed.template,
        date
      })
      return
    }
    if (parsed.type === 'planned-workout') {
      if (parsed.athleteId === props.athlete.id) {
        emit('movePlannedWorkout', {
          athleteId: props.athlete.id,
          workoutId: parsed.workoutId,
          date,
          sourceDate: parsed.date,
          isNote: parsed.isNote
        })
        return
      }

      emit('duplicatePlannedWorkout', {
        sourceAthleteId: parsed.athleteId,
        targetAthleteId: props.athlete.id,
        workoutId: parsed.workoutId,
        date
      })
    }
  }
</script>
