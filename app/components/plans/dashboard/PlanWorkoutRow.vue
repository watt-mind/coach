<template>
  <li
    class="group relative flex items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-5"
    :class="[
      today ? 'bg-primary/10' : 'hover:bg-muted',
      workout.isIndependent && 'bg-independent-stripes',
      workout.type === 'Rest' && 'text-muted'
    ]"
    :aria-current="today ? 'date' : undefined"
  >
    <UIcon
      name="i-ph-dots-six-vertical-bold"
      class="absolute left-0.5 hidden size-4 cursor-move text-dimmed opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 sm:block"
      :title="t('dashboard_drag_tip')"
    />
    <div class="w-10 shrink-0 text-center">
      <div class="text-xs text-muted">{{ weekday }}</div>
      <div class="text-base tabular-nums" :class="today ? 'font-semibold' : 'font-medium'">
        {{ dayOfMonth }}
      </div>
    </div>

    <UiSportIcon :type="workout.type" />

    <div class="min-w-0 flex-1">
      <NuxtLink
        :to="`/workouts/planned/${workout.id}`"
        class="line-clamp-2 font-medium text-highlighted after:absolute after:inset-0"
      >
        {{ workout.title }}
      </NuxtLink>
      <div class="text-sm tabular-nums text-muted">
        {{ meta }}
      </div>
      <div v-if="isSkipped" class="text-sm font-medium text-muted">
        {{ $t({ key: 'status_skipped', ns: 'a11y' }) }}
      </div>
      <div v-if="hasProfile" class="mt-1 sm:hidden">
        <MiniWorkoutChart :workout="workout" class="h-6 w-full max-w-48" />
      </div>
    </div>

    <div class="hidden w-28 shrink-0 sm:block">
      <MiniWorkoutChart v-if="hasProfile" :workout="workout" class="h-8 w-full" />
    </div>

    <span class="flex w-5 shrink-0 justify-center">
      <UIcon
        v-if="workout.completed"
        name="i-ph-check-circle-bold"
        class="size-5 text-success"
        role="img"
        :aria-label="t('dashboard_done')"
        :title="t('dashboard_done')"
      />
      <UIcon
        v-else-if="busy"
        name="i-ph-circle-notch-bold"
        class="size-5 animate-spin text-muted"
      />
    </span>

    <UDropdownMenu :items="menu" :content="{ align: 'end' }">
      <UButton
        class="relative shrink-0"
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-ph-dots-three-bold"
        :aria-label="t('dashboard_workout_actions', { title: workout.title })"
      />
    </UDropdownMenu>
  </li>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { sportFamily } from '#shared/sport-family'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { useEnumLabel } from '~/composables/useEnumLabel'

  const props = defineProps<{
    workout: any
    today: boolean
    /** Not yet on Intervals.icu. */
    local: boolean
    busy: boolean
    first: boolean
    last: boolean
  }>()

  const emit = defineEmits<{
    link: []
    unlink: []
    generate: []
    publish: []
    move: [step: -1 | 1]
  }>()

  const { t } = useTranslate('plans')
  const { activityTypeLabel } = useEnumLabel()
  const { distanceText } = useDistanceUnits()
  const { formatLocalizedDate } = useLocalizedDate()

  const isSkipped = computed(
    () => !props.workout.completed && props.workout.completionStatus === 'SKIPPED'
  )
  const weekday = computed(() =>
    formatLocalizedDate(props.workout.date, { weekday: 'short', timeZone: 'UTC' })
  )
  const dayOfMonth = computed(() => new Date(props.workout.date).getUTCDate())
  const hasProfile = computed(
    () => !!props.workout.structuredWorkout && props.workout.type !== 'Rest'
  )
  const publishable = computed(
    () => props.workout.type !== 'Rest' && props.workout.type !== 'Active Recovery'
  )

  const meta = computed(() => {
    const { workout } = props
    const family = sportFamily(workout.type)
    if (workout.type === 'Rest') return t.value('dashboard_rest_day')
    return [
      activityTypeLabel(workout.type),
      workout.durationSec ? formatDuration(workout.durationSec) : null,
      family === 'Run' && workout.distanceMeters ? distanceText(workout.distanceMeters) : null,
      family === 'Swim' && workout.distanceMeters
        ? `${Math.round(workout.distanceMeters)} m`
        : null,
      workout.tss ? `${Math.round(workout.tss)} TSS` : null,
      workout.targetArea ? t.value('dashboard_focus_area', { area: workout.targetArea }) : null
    ]
      .filter(Boolean)
      .join(' · ')
  })

  const menu = computed(() => {
    const actions: any[] = [
      props.workout.isIndependent
        ? {
            label: t.value('dashboard_link_to_plan'),
            icon: 'i-ph-link-bold',
            onSelect: () => emit('link')
          }
        : {
            label: t.value('dashboard_unlink_from_plan'),
            icon: 'i-ph-link-break-bold',
            onSelect: () => emit('unlink')
          }
    ]
    if (!hasProfile.value && publishable.value) {
      actions.push({
        label: t.value('dashboard_generate_structured'),
        icon: 'i-ph-sparkle-bold',
        disabled: props.busy,
        onSelect: () => emit('generate')
      })
    }
    if (publishable.value) {
      actions.push({
        label: t.value(props.local ? 'dashboard_publish_intervals' : 'dashboard_update_intervals'),
        icon: props.local ? 'i-ph-upload-simple-bold' : 'i-ph-arrows-clockwise-bold',
        disabled: props.busy,
        onSelect: () => emit('publish')
      })
    }
    return [
      actions,
      [
        {
          label: t.value('dashboard_move_earlier'),
          icon: 'i-ph-arrow-up-bold',
          disabled: props.first,
          onSelect: () => emit('move', -1)
        },
        {
          label: t.value('dashboard_move_later'),
          icon: 'i-ph-arrow-down-bold',
          disabled: props.last,
          onSelect: () => emit('move', 1)
        }
      ]
    ]
  })
</script>
