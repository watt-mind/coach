<template>
  <UModal v-model:open="isOpen" :title="t('quick_title')" :description="t('quick_description')">
    <!-- Hidden trigger - modal is controlled programmatically -->
    <span class="hidden" />

    <template #body>
      <div v-if="workout" class="space-y-8">
        <!-- Header Info -->
        <div class="flex items-start justify-between">
          <div>
            <h3 class="text-base font-semibold text-highlighted">
              {{ workout.title }}
            </h3>
            <div class="flex items-center gap-3 mt-1.5 text-xs text-muted font-medium">
              <div class="flex items-center gap-1.5">
                <UiSportIcon :type="workout.type" size="sm" />
                <span>{{ activityTypeLabel(workout.type) || t('quick_activity') }}</span>
              </div>
              <span class="opacity-30">•</span>
              <span>{{
                formatLocalizedDate(workout.date, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZone: timezone
                })
              }}</span>
            </div>
          </div>
          <div class="flex flex-col items-end gap-1 shrink-0">
            <UiDataAttribution
              v-if="
                [
                  'strava',
                  'garmin',
                  'zwift',
                  'apple_health',
                  'whoop',
                  'intervals',
                  'withings',
                  'hevy',
                  'wahoo'
                ].includes(workout.source)
              "
              :provider="workout.source"
              :device-name="workout.deviceName"
            />
            <UBadge
              v-else
              :color="workout.source === 'manual' ? 'warning' : 'neutral'"
              variant="subtle"
              size="xs"
              class="font-semibold text-xs"
            >
              {{ getWorkoutSourceLabel(workout, t) }}
            </UBadge>
          </div>
        </div>

        <dl class="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-default py-4 sm:grid-cols-4">
          <div v-for="stat in stats" :key="stat.label">
            <dt class="text-xs text-muted">{{ stat.label }}</dt>
            <dd class="mt-0.5 text-base font-semibold tabular-nums text-highlighted">
              {{ stat.value }}
              <span v-if="stat.unit" class="text-xs font-medium text-muted">{{ stat.unit }}</span>
            </dd>
          </div>
        </dl>

        <!-- Planned Workout Section -->
        <div
          v-if="workout.plannedWorkout"
          class="bg-elevated rounded-xl p-5 border border-default relative group"
        >
          <div class="absolute top-4 right-4">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-link-break-bold"
              :loading="isUnlinking"
              :title="t('quick_unlink_from_plan')"
              @click="
                () => {
                  void unlinkWorkout()
                }
              "
            />
          </div>

          <div class="flex items-center justify-between mb-6 pr-8">
            <div class="flex items-center gap-3">
              <div>
                <UIcon name="i-ph-calendar-blank-bold" class="w-5 h-5 text-muted" />
              </div>
              <div class="flex flex-col">
                <NuxtLink
                  :to="`/workouts/planned/${workout.plannedWorkout.id}`"
                  class="text-sm font-semibold text-default hover:text-primary transition-colors flex items-center gap-2 group/link"
                >
                  {{ workout.plannedWorkout.title }}
                  <UIcon
                    name="i-ph-arrow-square-out-bold"
                    class="w-3.5 h-3.5 opacity-0 group-hover/link:opacity-100 transition-opacity"
                  />
                </NuxtLink>
                <div class="flex gap-2 text-xs text-muted mt-0.5">
                  <span>{{
                    formatLocalizedDate(workout.plannedWorkout.date, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: 'UTC'
                    })
                  }}</span>
                  <span class="opacity-40">•</span>
                  <span>{{
                    activityTypeLabel(workout.plannedWorkout.type) || t('quick_workout')
                  }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Planned vs Actual Grid -->
          <div class="grid grid-cols-1 gap-4">
            <div
              class="grid grid-cols-3 gap-4 text-xs font-semibold text-default border-b border-default pb-2 px-1"
            >
              <span>{{ t('quick_metric') }}</span>
              <span class="text-center">{{ t('quick_prescribed') }}</span>
              <span class="text-right">{{ t('quick_observed') }}</span>
            </div>

            <div class="space-y-3 px-1">
              <div class="grid grid-cols-3 gap-4 items-center">
                <span class="text-xs font-semibold text-default">{{ t('quick_duration') }}</span>
                <span class="text-center text-xs font-semibold text-default tabular-nums">
                  {{
                    workout.plannedWorkout.durationSec
                      ? formatDuration(workout.plannedWorkout.durationSec)
                      : '—'
                  }}
                </span>
                <span
                  class="text-right text-sm font-semibold tabular-nums"
                  :class="
                    getComplianceColor(workout.durationSec, workout.plannedWorkout.durationSec)
                  "
                >
                  {{ formatDuration(workout.durationSec) }}
                </span>
              </div>

              <div
                v-if="workout.plannedWorkout.distanceMeters || workout.distanceMeters"
                class="grid grid-cols-3 gap-4 items-center"
              >
                <span class="text-xs font-semibold text-default">{{ t('quick_distance') }}</span>
                <span class="text-center text-xs font-semibold text-default tabular-nums">
                  {{
                    workout.plannedWorkout.distanceMeters
                      ? distanceText(workout.plannedWorkout.distanceMeters)
                      : '—'
                  }}
                </span>
                <span
                  class="text-right text-sm font-semibold tabular-nums"
                  :class="
                    getComplianceColor(
                      workout.distanceMeters,
                      workout.plannedWorkout.distanceMeters
                    )
                  "
                >
                  {{ workout.distanceMeters ? distanceText(workout.distanceMeters) : '—' }}
                </span>
              </div>

              <div
                v-if="workout.plannedWorkout.tss != null || getEffectiveTss(workout) != null"
                class="grid grid-cols-3 gap-4 items-center"
              >
                <span class="text-xs font-semibold text-default">{{ t('quick_load_tss') }}</span>
                <span class="text-center text-xs font-semibold text-default tabular-nums">
                  {{
                    workout.plannedWorkout.tss != null
                      ? Math.round(workout.plannedWorkout.tss)
                      : '—'
                  }}
                </span>
                <span
                  class="text-right text-sm font-semibold tabular-nums"
                  :class="
                    getStressScoreUnit(workout) === 'TSS' &&
                    getComplianceColor(getStressScore(workout), workout.plannedWorkout.tss)
                  "
                >
                  {{
                    getStressScoreUnit(workout) === 'TRIMP'
                      ? formatStressScore(workout)
                      : formatStressScore(workout)
                        ? Math.round(getStressScore(workout))
                        : '—'
                  }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Collapsible Description -->
        <div v-if="workout.description">
          <UAccordion
            color="neutral"
            variant="ghost"
            size="sm"
            :items="[
              {
                label: t('quick_workout_description'),
                slot: 'body',
                icon: 'i-ph-file-text-bold'
              }
            ]"
            :ui="{
              item: 'text-xs font-semibold',
              header: 'hover:bg-muted rounded-xl px-2'
            }"
          >
            <template #body>
              <div class="bg-muted rounded-xl p-5 border border-default mt-2">
                <p class="text-sm text-default whitespace-pre-wrap leading-relaxed font-medium">
                  {{ workoutDescriptionText(workout.description, t) }}
                </p>
              </div>
            </template>
          </UAccordion>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-between items-center gap-3 w-full">
        <div class="flex gap-2">
          <UButton
            color="error"
            variant="ghost"
            icon="i-ph-trash-bold"
            size="lg"
            :aria-label="t('quick_delete_label')"
            @click="
              () => {
                confirmDelete()
              }
            "
          />
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-ph-clipboard-bold"
            size="lg"
            :aria-label="t('quick_copy_id_label')"
            @click="
              () => {
                void copyWorkoutId()
              }
            "
          />
        </div>
        <div class="flex gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                void closeModal()
              }
            "
          >
            {{ $t({ key: 'common_close', ns: 'common' }) }}
          </UButton>
          <UButton
            color="primary"
            variant="solid"
            @click="
              () => {
                void viewFullWorkout()
              }
            "
          >
            {{ t('quick_view_details') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>

  <!-- Delete Confirmation Modal -->
  <UModal
    v-model:open="showDeleteConfirm"
    :title="t('quick_delete_title')"
    :description="t('quick_delete_description')"
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showDeleteConfirm = false
            }
          "
        >
          {{ t('quick_cancel') }}
        </UButton>
        <UButton
          color="error"
          :loading="isDeleting"
          @click="
            () => {
              void deleteWorkout()
            }
          "
        >
          {{ t('quick_delete') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Unlink Confirmation Modal -->
  <UModal
    v-model:open="showUnlinkConfirm"
    :title="t('quick_unlink_title')"
    :description="t('quick_unlink_description')"
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showUnlinkConfirm = false
            }
          "
        >
          {{ t('quick_cancel') }}
        </UButton>
        <UButton
          color="warning"
          :loading="isUnlinking"
          @click="
            () => {
              void executeUnlink()
            }
          "
        >
          {{ t('quick_unlink') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { formatDuration } from '~/composables/useFormat'
  import {
    getEffectiveTss,
    formatStressScore,
    getStressScore,
    getStressScoreUnit
  } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'
  import { workoutDescriptionText } from '~/utils/stored-texts'
  import { readWorkoutEnergy } from '~~/shared/workout-energy'

  const { activityTypeLabel } = useEnumLabel()

  const { t } = useTranslate('workout')

  const { distanceValue, distanceText, distanceUnit } = useDistanceUnits()

  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()

  const props = defineProps<{
    workout: any | null
    modelValue: boolean
  }>()

  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    deleted: [workoutId: string]
    updated: [workoutId: string]
  }>()

  const isOpen = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value)
  })

  const isDeleting = ref(false)
  const isUnlinking = ref(false)
  const showDeleteConfirm = ref(false)
  const showUnlinkConfirm = ref(false)
  const unlinkPlanId = ref<string | null>()
  /** The workout a confirmation was opened for. */
  const confirmTargetId = ref<string | null>(null)
  const toast = useToast()
  const { serverError } = useServerMessage()

  watch(
    () => props.workout?.id,
    () => {
      showDeleteConfirm.value = false
      showUnlinkConfirm.value = false
    }
  )

  function closeModal() {
    isOpen.value = false
  }

  function copyWorkoutId() {
    if (!props.workout?.id) return
    navigator.clipboard.writeText(props.workout.id)
    toast.add({
      title: t.value('quick_copied'),
      description: t.value('quick_id_copied'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  }

  function unlinkWorkout() {
    if (!props.workout?.id) return
    confirmTargetId.value = props.workout.id
    unlinkPlanId.value = props.workout.plannedWorkoutId
    showUnlinkConfirm.value = true
  }

  function confirmDelete() {
    if (!props.workout?.id) return
    confirmTargetId.value = props.workout.id
    showDeleteConfirm.value = true
  }

  async function executeUnlink() {
    const id = confirmTargetId.value
    if (!id) return

    isUnlinking.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${id}/unlink`, {
        method: 'POST',
        body: { plannedWorkoutId: unlinkPlanId.value }
      })

      toast.add({
        title: t.value('quick_unlinked'),
        description: t.value('quick_unlinked_desc'),
        color: 'success'
      })

      emit('updated', id)
      // The athlete may be looking at another workout by now
      if (props.workout?.id === id) closeModal()
    } catch (error: any) {
      console.error('Failed to unlink workout:', error)
      toast.add({
        title: t.value('quick_error'),
        description: serverError(error) || t.value('quick_unlink_failed'),
        color: 'error'
      })
      // It is linked to another plan by now, which this window does not show
      if (error?.statusCode === 409) {
        emit('updated', id)
        if (props.workout?.id === id) closeModal()
      }
    } finally {
      isUnlinking.value = false
      if (props.workout?.id === id) showUnlinkConfirm.value = false
    }
  }

  async function deleteWorkout() {
    const id = confirmTargetId.value
    if (!id) return

    isDeleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${id}`, {
        method: 'DELETE'
      })

      toast.add({
        title: t.value('quick_deleted'),
        color: 'success'
      })

      emit('deleted', id)
      if (props.workout?.id === id) {
        showDeleteConfirm.value = false
        closeModal()
      }
    } catch (error) {
      console.error('Failed to delete workout:', error)
      toast.add({
        title: t.value('quick_error'),
        description: t.value('quick_delete_failed'),
        color: 'error'
      })
    } finally {
      isDeleting.value = false
    }
  }

  function viewFullWorkout() {
    if (props.workout) {
      navigateTo(`/workouts/${props.workout.id}`)
    }
  }

  const stats = computed(() => {
    const workout = props.workout
    if (!workout) return []
    const { kilojoules } = readWorkoutEnergy(workout)
    const load = getEffectiveTss(workout)
    return [
      {
        label: t.value('quick_duration'),
        value: workout.durationSec ? formatDuration(workout.durationSec) : null
      },
      {
        label: getStressScoreUnit(workout),
        value: load != null ? Math.round(load) : null
      },
      {
        label: t.value('quick_distance'),
        value: workout.distanceMeters
          ? distanceValue(workout.distanceMeters, workout.distanceMeters < 10000 ? 2 : 1)
          : null,
        unit: distanceUnit.value
      },
      { label: t.value('quick_avg_hr'), value: workout.averageHr, unit: 'bpm' },
      { label: t.value('quick_avg_power'), value: workout.averageWatts, unit: 'W' },
      { label: t.value('quick_norm_power'), value: workout.normalizedPower, unit: 'W' },
      {
        label: t.value('quick_energy'),
        value: kilojoules && formatNumber(kilojoules),
        unit: 'kJ'
      },
      { label: 'RPE', value: workout.rpe, unit: '/ 10' }
    ].filter((stat) => stat.value || (stat.label === 'TSS' && load === 0))
  })

  function getComplianceColor(
    actual: number | null | undefined,
    planned: number | null | undefined
  ) {
    if (!actual || !planned) return ''
    const ratio = actual / planned
    if (ratio >= 0.9 && ratio <= 1.1) return 'text-highlighted'
    if (ratio >= 0.8 && ratio <= 1.2) return 'text-warning'
    return 'text-error'
  }
</script>
