<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'

  const props = defineProps<{ workout: any; unlinkingId: string | null; promoting: boolean }>()

  const emit = defineEmits<{ promote: []; unlink: [id: string, title?: string | null] }>()

  const { t } = useTranslate('workout')
  const { formatDateUTC, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()

  const formatDate = (date: string | Date) =>
    formatLocalizedDate(date, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone.value
    })

  // The link is stored on the duplicate, so that is the workout to unlink.
  const linkedWorkouts = computed(() => {
    const { workout } = props
    if (!workout.isDuplicate) {
      return (workout.duplicates || []).map((item: any) => ({ item, duplicateId: item.id }))
    }
    return workout.canonicalWorkout
      ? [{ item: workout.canonicalWorkout, duplicateId: workout.id }]
      : []
  })
</script>

<template>
  <div class="divide-y divide-default *:py-5 *:first:pt-0 *:last:pb-0">
    <div v-if="workout.isDuplicate || linkedWorkouts.length">
      <h3 class="text-sm font-semibold text-highlighted">
        {{ workout.isDuplicate ? t('version_duplicate_title') : t('version_linked_duplicates') }}
      </h3>
      <p class="mt-1 max-w-prose text-sm text-muted">
        {{ workout.isDuplicate ? t('version_duplicate_desc') : t('version_linked_desc') }}
      </p>
      <p v-if="workout.isDuplicate && linkedWorkouts.length" class="mt-4 text-sm text-muted">
        {{ t('version_original_ref') }}
      </p>
      <ul class="mt-2 divide-y divide-default">
        <li
          v-for="{ item, duplicateId } in linkedWorkouts"
          :key="item.id"
          class="flex flex-wrap items-center justify-between gap-3 py-3"
        >
          <NuxtLink :to="`/workouts/${item.id}`" class="group min-w-0 flex-1">
            <span class="block truncate font-medium text-highlighted group-hover:underline">{{
              item.title
            }}</span>
            <span class="text-sm text-muted">{{ formatDate(item.date) }}</span>
          </NuxtLink>
          <UiDataAttribution
            :provider="item.source"
            :device-name="item.deviceName"
            :fallback-label="getWorkoutSourceLabel(item, t)"
            mode="minimal"
          />
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            icon="i-ph-link-break-bold"
            :loading="unlinkingId === duplicateId"
            @click="emit('unlink', duplicateId, item.title)"
          >
            {{ t('detail_unlink') }}
          </UButton>
        </li>
      </ul>
      <UButton
        v-if="workout.isDuplicate"
        size="sm"
        color="neutral"
        variant="outline"
        icon="i-ph-repeat-bold"
        class="mt-3"
        :loading="promoting"
        @click="emit('promote')"
      >
        {{ t('version_promote_button') }}
      </UButton>
    </div>

    <div v-if="workout.plannedWorkout">
      <h3 class="text-sm font-semibold text-highlighted">{{ t('version_prescribed_plan') }}</h3>
      <NuxtLink :to="`/workouts/planned/${workout.plannedWorkout.id}`" class="group mt-2 block">
        <span class="block font-medium text-highlighted group-hover:underline">{{
          workout.plannedWorkout.title
        }}</span>
        <span class="text-sm text-muted">{{ formatDateUTC(workout.plannedWorkout.date) }}</span>
      </NuxtLink>
    </div>
  </div>
</template>
