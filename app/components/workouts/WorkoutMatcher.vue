<template>
  <div class="space-y-4">
    <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
      <!-- Left: Unmatched Completed Workouts -->
      <div class="flex min-w-0 flex-col">
        <div class="mb-2 text-sm font-semibold text-highlighted">
          {{ t('matcher_completed') }}
        </div>
        <div
          role="group"
          :aria-label="t('matcher_completed')"
          class="max-h-[45dvh] space-y-2 overflow-y-auto"
        >
          <div
            v-for="workout in completedWorkouts"
            :key="workout.id"
            v-press
            :aria-pressed="selectedCompleted?.id === workout.id"
            class="p-3 rounded-lg border cursor-pointer hover:border-primary transition-colors"
            :class="
              selectedCompleted?.id === workout.id
                ? 'border-primary bg-primary/5'
                : 'border-default'
            "
            @click="
              () => {
                selectedCompleted = workout
              }
            "
          >
            <div class="text-sm font-medium text-highlighted">{{ workout.title }}</div>
            <div class="text-xs text-muted flex gap-2 mt-1">
              <span>{{ formatDayTime(workout.date) }}</span>
              <template v-if="formatStressScore(workout)">
                <span>•</span>
                <span>{{ formatStressScore(workout) }}</span>
              </template>
            </div>
          </div>
          <div v-if="completedWorkouts.length === 0" class="text-center py-10 text-muted text-sm">
            {{ t('matcher_no_completed') }}
          </div>
        </div>
      </div>

      <!-- Right: Planned Workouts -->
      <div class="flex min-w-0 flex-col">
        <div class="mb-2 text-sm font-semibold text-highlighted">
          {{ t('matcher_planned') }}
        </div>
        <div
          role="group"
          :aria-label="t('matcher_planned')"
          class="max-h-[45dvh] space-y-2 overflow-y-auto"
        >
          <div
            v-for="planned in linkablePlans"
            :key="planned.id"
            v-press
            :aria-pressed="selectedPlanned?.id === planned.id"
            class="p-3 rounded-lg border cursor-pointer hover:border-primary transition-colors"
            :class="
              selectedPlanned?.id === planned.id ? 'border-primary bg-primary/5' : 'border-default'
            "
            @click="
              () => {
                selectedPlanned = planned
              }
            "
          >
            <div class="text-sm font-medium text-highlighted">{{ planned.title }}</div>
            <div class="text-xs text-muted flex gap-2 mt-1">
              <span>{{ formatDay(planned.date) }}</span>
              <span>•</span>
              <span>{{ activityTypeLabel(planned.type) }}</span>
              <template v-if="(planned.tss ?? planned.plannedTss) != null">
                <span>•</span>
                <span>{{ Math.round(planned.tss ?? planned.plannedTss) }} TSS</span>
              </template>
            </div>
          </div>
          <div v-if="linkablePlans.length === 0" class="text-center py-10 text-muted text-sm">
            {{ t('matcher_no_planned') }}
          </div>
        </div>
      </div>
    </div>

    <!-- Actions -->
    <div class="flex justify-end gap-2 border-t border-default pt-4">
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            emit('cancel')
          }
        "
      >
        {{ $t({ key: 'common_cancel', ns: 'common' }) }}
      </UButton>
      <UButton
        :disabled="!canMatch"
        color="primary"
        :loading="matching"
        @click="
          () => {
            void matchWorkouts()
          }
        "
      >
        {{ t('matcher_link') }}
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { formatStressScore } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { getCalendarActivityDateKey } from '~/utils/calendar'

  const { activityTypeLabel } = useEnumLabel()

  const { t } = useTranslate('workout')
  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const formatDayTime = (date: string | Date) =>
    formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone.value
    })
  // A planned workout belongs to a day, not to a time.
  const formatDay = (date: string | Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const { serverError } = useServerMessage()
  const toast = useToast()

  const props = defineProps<{
    completedWorkouts: any[]
    plannedWorkouts: any[]
  }>()

  const emit = defineEmits(['matched', 'cancel', 'stale'])

  const selectedCompleted = ref<any>(null)
  const selectedPlanned = ref<any>(null)
  const matching = defineModel<boolean>('matching', { default: false })

  /** Only plans of the same day can be linked, so a chosen workout leaves just those. */
  const linkablePlans = computed(() => {
    const completed = selectedCompleted.value
    if (!completed) return props.plannedWorkouts
    const day = getCalendarActivityDateKey(completed, timezone.value)
    return props.plannedWorkouts.filter(
      (planned) => getCalendarActivityDateKey(planned, timezone.value) === day
    )
  })
  // A reload brings new objects. A choice that is no longer offered must not be linked.
  const stillOffered = (list: any[], chosen: any) =>
    list.find((entry) => entry.id === chosen?.id) ?? null
  watch(
    () => props.completedWorkouts,
    (workouts) => {
      selectedCompleted.value = stillOffered(workouts, selectedCompleted.value)
    }
  )
  watch(linkablePlans, (plans) => {
    selectedPlanned.value = stillOffered(plans, selectedPlanned.value)
  })

  const canMatch = computed(() => selectedCompleted.value && selectedPlanned.value)

  async function matchWorkouts() {
    if (!canMatch.value || matching.value) return

    matching.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${selectedCompleted.value.id}/link`, {
        method: 'POST',
        timeout: 60_000,
        // The matcher offers unlinked workouts only, so an existing link is news to it.
        body: { plannedWorkoutId: selectedPlanned.value.id, expectUnlinked: true }
      })

      emit('matched')
      selectedCompleted.value = null
      selectedPlanned.value = null
    } catch (error) {
      console.error('Failed to link workouts', error)
      if ((error as { statusCode?: number }).statusCode === 409) emit('stale')
      toast.add({
        title: t.value('matcher_link_failed'),
        description: serverError(error) || t.value('map_try_again'),
        color: 'error'
      })
    } finally {
      matching.value = false
    }
  }
</script>
