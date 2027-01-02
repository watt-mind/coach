<template>
  <li class="flex items-center gap-3 py-3" data-testid="workout-idea">
    <UiSportIcon :type="idea.type" />
    <div class="min-w-0 flex-1">
      <p class="break-words text-base font-semibold text-highlighted">{{ idea.title }}</p>
      <p class="text-sm text-muted">{{ facts }}</p>
      <p v-if="reason" class="text-sm text-muted">{{ reason }}</p>
    </div>
    <MiniWorkoutChart
      v-if="hasChart"
      class="hidden! h-10 w-36 shrink-0 sm:block!"
      :workout="idea"
      :sport-settings="sportSettings"
      :preference="chartPreference"
    />
    <UButton
      color="neutral"
      variant="outline"
      :icon="idea.source === 'plan' ? 'i-ph-arrow-left-bold' : 'i-ph-plus-bold'"
      :loading="loading"
      :disabled="disabled"
      :aria-label="`${action}: ${idea.title}`"
      @click="$emit('add')"
    >
      {{ action }}
    </UButton>
  </li>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { WorkoutIdea } from '#shared/today-ideas'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { formatCompactDuration } from '~/utils/duration'

  const props = defineProps<{
    idea: WorkoutIdea
    sportSettings?: any
    chartPreference?: 'power' | 'hr' | 'pace'
    loading?: boolean
    disabled?: boolean
  }>()
  defineEmits<{ add: [] }>()

  const { t } = useTranslate('dashboard')
  const { formatDate, formatDateUTC } = useFormat()
  const { activityTypeLabel } = useEnumLabel()

  const action = computed(() =>
    t.value(props.idea.source === 'plan' ? 'today_idea_move' : 'today_idea_add')
  )

  const hasChart = computed(() => Boolean((props.idea.structuredWorkout as any)?.steps?.length))

  const facts = computed(() =>
    [
      props.idea.durationSec && formatCompactDuration(Math.round(props.idea.durationSec / 60) * 60),
      props.idea.tss && `${Math.round(props.idea.tss)} TSS`,
      activityTypeLabel(props.idea.type)
    ]
      .filter(Boolean)
      .join(' · ')
  )

  const reason = computed(() => {
    const { source, day, times = 0 } = props.idea
    if (source === 'plan')
      return t.value('today_idea_planned', { date: formatDateUTC(day!, 'EEE, MMM d') })
    if (source === 'library') {
      // The list of the library doesn't have to say so in every row
      if (day === undefined) return ''
      return day
        ? t.value('today_idea_library_used', { date: formatDate(day, 'MMM d') })
        : t.value('today_idea_library')
    }
    if (source === 'starter') return ''
    return times > 1
      ? t.value('today_idea_often', { count: times })
      : t.value('today_idea_last', { date: formatDateUTC(day!, 'MMM d') })
  })
</script>
