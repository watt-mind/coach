<template>
  <div
    class="group/workout relative rounded-lg border bg-default p-2 transition-colors hover:bg-muted"
    :class="workoutCardTone(workout)"
  >
    <!-- The icon and actions have their own row, so the title gets the full width of a narrow day. -->
    <div class="mb-1 flex h-6 items-center justify-between gap-1">
      <UiSportIcon :type="isNote ? 'Note' : workout.type" size="sm" />
      <div
        class="flex items-center transition-opacity lg:opacity-0 lg:group-hover/workout:opacity-100 lg:group-focus-within/workout:opacity-100"
      >
        <UButton
          :aria-label="inLibrary ? t('architect_in_library') : t('architect_copy_to_library')"
          color="neutral"
          variant="ghost"
          size="xs"
          class="p-1"
          icon="i-ph-file-plus-bold"
          :disabled="inLibrary || copying"
          :title="inLibrary ? t('architect_in_library') : t('architect_copy_to_library')"
          @click.stop="$emit('copy-to-library', workout)"
        />
        <UButton
          :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
          color="neutral"
          variant="ghost"
          size="xs"
          class="p-1"
          icon="i-ph-note-pencil-bold"
          @click.stop="$emit('edit', workout)"
        />
        <UButton
          :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
          color="neutral"
          variant="ghost"
          size="xs"
          class="p-1"
          icon="i-ph-trash-bold"
          @click.stop="$emit('remove', workout.id)"
        />
      </div>
    </div>

    <button
      class="block w-full min-w-0 text-left"
      @click="
        () => {
          void $emit('edit', workout)
        }
      "
    >
      <div class="break-words text-xs font-semibold leading-snug text-highlighted">
        {{ workout.title }}
      </div>
      <div
        v-if="workout.description"
        class="mt-1.5 text-2xs text-muted"
        :class="isNote ? 'whitespace-pre-line break-words line-clamp-6' : 'line-clamp-2'"
      >
        {{ displayDescription }}
      </div>

      <MiniWorkoutChart
        v-if="workout.structuredWorkout && !isNote"
        :workout="workout"
        class="mt-2 h-8 w-full"
      />
      <div
        v-if="!isNote"
        class="mt-2 flex flex-wrap items-center justify-between gap-x-2 text-2xs font-medium text-muted"
      >
        <span class="whitespace-nowrap">{{
          formatMinutes(Math.round((workout.durationSec || 0) / 60))
        }}</span>
        <!-- A structured session without a load gets one from its steps when the plan is saved. -->
        <span class="whitespace-nowrap"
          >{{
            !workout.tss && workout.structuredWorkout ? '–' : Math.round(workout.tss || 0)
          }}
          TSS</span
        >
      </div>
    </button>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { computed, toRefs } from 'vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'

  const { t } = useTranslate('plans')

  defineEmits<{
    edit: [workout: any]
    remove: [id: string]
    'copy-to-library': [workout: any]
  }>()

  const props = defineProps<{
    workout: any
    inLibrary?: boolean
    copying?: boolean
  }>()

  const { workout, inLibrary } = toRefs(props)

  const isNote = computed(
    () => workout.value?.category === 'Note' || workout.value?.type === 'Note'
  )

  const displayDescription = computed(() =>
    String(workout.value?.description || '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )

  function formatMinutes(minutes: number) {
    const safeMinutes = Math.max(0, Math.round(minutes || 0))
    const hours = Math.floor(safeMinutes / 60)
    const remainder = safeMinutes % 60
    if (!hours) return `${remainder}m`
    if (!remainder) return `${hours}h`
    return `${hours}h ${remainder}m`
  }

  function workoutCardTone(workout: any) {
    if (workout.category === 'Note' || workout.type === 'Note') return 'border-warning/25'
    const type = String(workout.type || '').toUpperCase()
    if (type.includes('RUN')) return 'border-success/25'
    if (type.includes('RIDE') || type.includes('BIKE') || type.includes('CYCLE'))
      return 'border-default'
    if (type.includes('REST') || type.includes('RECOVERY')) return 'border-warning/25'
    if (type.includes('GYM') || type.includes('STRENGTH')) return 'border-default'
    return 'border-default'
  }
</script>
