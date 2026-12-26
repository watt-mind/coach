<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-base font-semibold text-highlighted">{{ t('next_up_header') }}</h2>
      <UButton to="/plan" variant="link" color="neutral" size="sm" class="px-0">
        {{ t('next_up_open_plan') }}
      </UButton>
    </div>

    <div v-if="loading && !workouts.length" class="mt-3 space-y-3">
      <USkeleton v-for="i in 3" :key="i" class="h-10 w-full" />
    </div>

    <div v-else-if="error" class="mt-2">
      <p class="text-sm text-muted">{{ error }}</p>
      <UButton
        variant="outline"
        color="neutral"
        size="sm"
        icon="i-ph-arrows-clockwise-bold"
        class="mt-2"
        @click="$emit('retry')"
      >
        {{ t('upcoming_workouts_retry') }}
      </UButton>
    </div>

    <p v-else-if="next.length === 0" class="mt-2 text-sm text-muted">
      {{ t('upcoming_workouts_empty') }}
    </p>

    <ul v-else class="mt-2 divide-y divide-default">
      <li v-for="workout in next" :key="workout.id">
        <NuxtLink
          :to="`/workouts/planned/${workout.id}`"
          class="group flex items-center gap-3 py-2.5"
          @click="trackWidgetClick('upcoming_workouts', 'open_workout')"
        >
          <UiSportIcon :type="workout.type" />
          <span class="min-w-0 flex-1">
            <span
              class="block truncate text-sm font-medium text-highlighted transition-colors group-hover:text-primary"
              >{{ workout.title }}</span
            >
            <span class="block text-sm text-muted">{{ meta(workout) }}</span>
          </span>
        </NuxtLink>
      </li>
    </ul>

    <NuxtLink
      v-if="event"
      :to="`/events/${event.id}`"
      class="group mt-2 flex items-baseline justify-between gap-3 border-t border-default pt-3"
    >
      <span class="min-w-0">
        <span
          class="block truncate text-sm font-medium text-highlighted transition-colors group-hover:text-primary"
          >{{ event.title }}</span
        >
        <span class="block text-sm text-muted">{{ formatDateUTC(event.date, 'MMM d') }}</span>
      </span>
      <span class="shrink-0 text-lg font-semibold tabular-nums text-highlighted">{{
        eventCountdown
      }}</span>
    </NuxtLink>
  </section>
</template>

<script setup lang="ts">
  import { isPlannedNote } from '~~/shared/planned-note'
  import { calendarDaysBetween, eventLastDay, isMultiDayEventRunning } from '~~/shared/event-dates'
  import { formatCompactDuration } from '~/utils/duration'
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{
    workouts: any[]
    events?: any[] | null
    loading: boolean
    error: string | null
  }>()
  defineEmits<{ retry: [] }>()

  const { t } = useTranslate('dashboard')
  const { t: tEvents } = useTranslate('events')
  const { formatDateUTC } = useFormat()
  const { trackWidgetClick } = useAnalytics()

  const { today } = useLocalDay()
  const dayOf = (date: string) => new Date(date).toISOString().slice(0, 10)

  // Today's own workout is already the headline of the page.
  const next = computed(() =>
    props.workouts
      .filter((w) => dayOf(w.date) > today.value && w.type !== 'Rest' && !isPlannedNote(w))
      .slice(0, 3)
  )

  function meta(workout: any): string {
    return [
      formatDateUTC(workout.date, 'EEE d'),
      workout.durationSec && formatCompactDuration(Math.round(workout.durationSec / 60) * 60),
      workout.tss && `${Math.round(workout.tss)} TSS`
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const localEvents = ref<any[] | null>(null)
  const hasProvidedEvents = computed(() => props.events !== undefined)
  const resolvedEvents = computed(() =>
    hasProvidedEvents.value ? props.events : localEvents.value
  )
  const event = computed(() => {
    const list = resolvedEvents.value
    if (!Array.isArray(list)) return null
    return (
      list
        .filter((e: any) => eventLastDay(e) >= today.value)
        .sort((a: any, b: any) => Date.parse(a.date) - Date.parse(b.date))[0] ?? null
    )
  })
  const eventCountdown = computed(() => {
    if (isMultiDayEventRunning(event.value, today.value)) return tEvents.value('table_running')
    const days = calendarDaysBetween(today.value, event.value.date)
    return days === 0
      ? t.value('athlete_profile_date_today_title')
      : t.value('athlete_profile_days_until', { count: days })
  })

  onMounted(async () => {
    if (hasProvidedEvents.value) return
    try {
      const events = await $fetch<any, string & {}>('/api/events')
      localEvents.value = Array.isArray(events) ? events : []
    } catch (error) {
      console.error('Failed to load the next event:', error)
    }
  })
</script>
