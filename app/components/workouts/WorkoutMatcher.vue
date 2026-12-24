<template>
  <div class="space-y-4">
    <div class="flex justify-between items-center mb-4">
      <h3 class="text-base font-semibold text-highlighted">{{ t('matcher_title') }}</h3>
      <p class="text-sm text-muted">{{ t('matcher_desc') }}</p>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-6 h-[500px]">
      <!-- Left: Unmatched Completed Workouts -->
      <div class="border border-default rounded-lg flex flex-col">
        <div class="p-3 bg-muted border-b border-default font-medium">
          {{ t('matcher_completed') }}
        </div>
        <div
          role="group"
          :aria-label="t('matcher_completed')"
          class="flex-1 overflow-y-auto p-2 space-y-2"
        >
          <div
            v-for="workout in completedWorkouts"
            :key="workout.id"
            v-press
            :aria-pressed="selectedCompleted?.id === workout.id"
            class="p-3 rounded border cursor-pointer hover:border-primary transition-colors"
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
            <div class="font-semibold">{{ workout.title }}</div>
            <div class="text-xs text-muted flex gap-2 mt-1">
              <span>{{ formatDayTime(workout.date) }}</span>
              <span>•</span>
              <span>{{ Math.round(workout.tss || 0) }} TSS</span>
            </div>
          </div>
          <div v-if="completedWorkouts.length === 0" class="text-center py-10 text-muted text-sm">
            {{ t('matcher_no_completed') }}
          </div>
        </div>
      </div>

      <!-- Right: Planned Workouts -->
      <div class="border border-default rounded-lg flex flex-col">
        <div class="p-3 bg-muted border-b border-default font-medium">
          {{ t('matcher_planned') }}
        </div>
        <div
          role="group"
          :aria-label="t('matcher_planned')"
          class="flex-1 overflow-y-auto p-2 space-y-2"
        >
          <div
            v-for="planned in plannedWorkouts"
            :key="planned.id"
            v-press
            :aria-pressed="selectedPlanned?.id === planned.id"
            class="p-3 rounded border cursor-pointer hover:border-primary transition-colors"
            :class="
              selectedPlanned?.id === planned.id ? 'border-primary bg-primary/5' : 'border-default'
            "
            @click="
              () => {
                selectedPlanned = planned
              }
            "
          >
            <div class="font-semibold">{{ planned.title }}</div>
            <div class="text-xs text-muted flex gap-2 mt-1">
              <span>{{ formatDayTime(planned.date) }}</span>
              <span>•</span>
              <span>{{ planned.tss }} TSS</span>
            </div>
            <div class="text-xs text-primary mt-1">{{ activityTypeLabel(planned.type) }}</div>
          </div>
          <div v-if="plannedWorkouts.length === 0" class="text-center py-10 text-muted text-sm">
            {{ t('matcher_no_planned') }}
          </div>
        </div>
      </div>
    </div>

    <!-- Actions -->
    <div class="flex justify-end pt-4 border-t border-default">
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
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'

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
  const toast = useToast()

  const props = defineProps<{
    completedWorkouts: any[]
    plannedWorkouts: any[]
  }>()

  const emit = defineEmits(['matched'])

  const selectedCompleted = ref<any>(null)
  const selectedPlanned = ref<any>(null)
  const matching = ref(false)

  const canMatch = computed(() => selectedCompleted.value && selectedPlanned.value)

  async function matchWorkouts() {
    if (!canMatch.value) return

    matching.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${selectedCompleted.value.id}/link`, {
        method: 'POST',
        body: { plannedWorkoutId: selectedPlanned.value.id }
      })

      emit('matched')
      selectedCompleted.value = null
      selectedPlanned.value = null
    } catch (error) {
      console.error('Failed to link workouts', error)
      toast.add({
        title: t.value('matcher_link_failed'),
        description: t.value('map_try_again'),
        color: 'error'
      })
    } finally {
      matching.value = false
    }
  }
</script>
