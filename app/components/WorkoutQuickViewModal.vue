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
            <!-- Data Capability Icons -->
            <div class="flex items-center gap-2 mt-3">
              <UTooltip
                v-for="badge in getDataBadges(workout)"
                :key="badge.label"
                :text="badge.label"
              >
                <span tabindex="0" role="img" :aria-label="badge.label" class="inline-flex">
                  <UIcon :name="badge.icon" class="size-5 shrink-0 text-muted" />
                </span>
              </UTooltip>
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
              {{ getWorkoutSourceLabel(workout) }}
            </UBadge>
          </div>
        </div>

        <!-- Clean Stats Grid (Top Level) -->
        <div class="bg-default rounded-xl border border-default overflow-hidden">
          <div
            class="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y divide-default border-b border-default"
          >
            <div v-if="workout.durationSec" class="p-4 bg-muted">
              <span class="block text-xs font-medium text-muted mb-1">{{
                t('quick_duration')
              }}</span>
              <span class="text-base font-semibold text-highlighted tabular-nums">{{
                formatDuration(workout.durationSec)
              }}</span>
            </div>

            <div v-if="getStressScore(workout)" class="p-4 bg-muted">
              <span class="block text-xs font-medium text-muted mb-1">{{
                getStressScoreUnit(workout)
              }}</span>
              <span class="text-base font-semibold text-success tabular-nums">{{
                Math.round(getStressScore(workout))
              }}</span>
            </div>

            <div v-if="workout.averageHr" class="p-4 bg-muted border-t-0">
              <span class="block text-xs font-medium text-muted mb-1">{{ t('quick_avg_hr') }}</span>
              <span class="text-base font-semibold text-muted tabular-nums"
                >{{ workout.averageHr }}<span class="text-xs ml-0.5 text-muted">bpm</span></span
              >
            </div>

            <div v-if="workout.kilojoules" class="p-4 bg-muted border-t-0">
              <span class="block text-xs font-medium text-muted mb-1">{{ t('quick_energy') }}</span>
              <span class="text-base font-semibold text-warning tabular-nums"
                >{{ workout.kilojoules }}<span class="text-xs ml-0.5 text-muted">kJ</span></span
              >
            </div>

            <div v-if="workout.distanceMeters" class="p-4 bg-muted">
              <span class="block text-xs font-medium text-muted mb-1">{{
                t('quick_distance')
              }}</span>
              <span class="text-base font-semibold text-highlighted tabular-nums"
                >{{ distanceValue(workout.distanceMeters, 2)
                }}<span class="text-xs ml-0.5 text-muted">{{ distanceUnit }}</span></span
              >
            </div>

            <div v-if="workout.averageWatts" class="p-4 bg-muted">
              <span class="block text-xs font-medium text-muted mb-1">{{
                t('quick_avg_power')
              }}</span>
              <span class="text-base font-semibold text-muted tabular-nums"
                >{{ workout.averageWatts }}<span class="text-xs ml-0.5 text-muted">W</span></span
              >
            </div>

            <div v-if="workout.normalizedPower" class="p-4 bg-muted">
              <span class="block text-xs font-medium text-muted mb-1">{{
                t('quick_norm_power')
              }}</span>
              <span class="text-base font-semibold text-info tabular-nums"
                >{{ workout.normalizedPower }}<span class="text-xs ml-0.5 text-muted">W</span></span
              >
            </div>

            <div v-if="workout.rpe" class="p-4 bg-muted">
              <span class="block text-xs font-medium text-muted mb-1">RPE</span>
              <span class="text-base font-semibold text-highlighted tabular-nums"
                >{{ workout.rpe }}<span class="text-xs ml-0.5 text-muted">/10</span></span
              >
            </div>
          </div>
        </div>

        <!-- Planned Workout Section -->
        <div
          v-if="workout.plannedWorkout"
          class="bg-elevated rounded-xl p-5 border border-default relative group"
        >
          <div class="absolute top-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-link-break-bold"
              :loading="isUnlinking"
              :title="t('quick_unlink_from_plan')"
              class="font-semibold text-2xs"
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
                <div class="flex gap-2 text-xs font-semibold text-info mt-0.5">
                  <span>{{
                    formatLocalizedDate(workout.plannedWorkout.date, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: 'UTC'
                    })
                  }}</span>
                  <span class="opacity-40">•</span>
                  <span>{{ workout.plannedWorkout.type || t('quick_workout') }}</span>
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
                v-if="workout.plannedWorkout.tss || workout.tss"
                class="grid grid-cols-3 gap-4 items-center"
              >
                <span class="text-xs font-semibold text-default">{{ t('quick_load_tss') }}</span>
                <span class="text-center text-xs font-semibold text-default tabular-nums">
                  {{ workout.plannedWorkout.tss ? Math.round(workout.plannedWorkout.tss) : '—' }}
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
                      : Math.round(getStressScore(workout)) || '—'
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
                  {{ workout.description }}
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
                showDeleteConfirm = true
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
            class="font-semibold text-xs px-5 py-2.5"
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
            class="font-semibold text-xs px-8 py-2.5"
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
  import { formatStressScore, getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'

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
  const toast = useToast()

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
    showUnlinkConfirm.value = true
  }

  async function executeUnlink() {
    if (!props.workout?.id) return

    isUnlinking.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${props.workout.id}/unlink`, {
        method: 'POST'
      })

      toast.add({
        title: t.value('quick_unlinked'),
        description: t.value('quick_unlinked_desc'),
        color: 'success'
      })

      emit('updated', props.workout.id)
      closeModal()
    } catch (error) {
      console.error('Failed to unlink workout:', error)
      toast.add({
        title: t.value('quick_error'),
        description: t.value('quick_unlink_failed'),
        color: 'error'
      })
    } finally {
      isUnlinking.value = false
      showUnlinkConfirm.value = false
    }
  }

  async function deleteWorkout() {
    if (!props.workout?.id) return

    isDeleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${props.workout.id}`, {
        method: 'DELETE'
      })

      toast.add({
        title: t.value('quick_deleted'),
        color: 'success'
      })

      showDeleteConfirm.value = false
      emit('deleted', props.workout.id)
      closeModal()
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

  function formatDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)

    if (h > 0) {
      return `${h}h ${m}m`
    }
    return `${m}m`
  }

  function getDataBadges(workout: any) {
    const badges = []
    if (workout.averageHr > 0)
      badges.push({ icon: 'i-ph-heart-bold', label: t.value('quick_badge_hr') })
    if (workout.averageWatts > 0)
      badges.push({ icon: 'i-ph-lightning-bold', label: t.value('quick_badge_power') })
    if (workout.distanceMeters > 0) badges.push({ icon: 'i-ph-map-pin-bold', label: 'GPS' })
    if (workout.averageCadence > 0)
      badges.push({ icon: 'i-ph-sneaker-move-bold', label: t.value('quick_badge_cadence') })
    if (workout.streams)
      badges.push({
        icon: 'i-ph-chart-bar-bold',
        label: t.value('quick_badge_streams')
      })
    if (workout.elevationGain > 0)
      badges.push({
        icon: 'i-ph-trend-up-bold',
        label: t.value('quick_badge_elevation')
      })
    return badges
  }

  function getComplianceColor(
    actual: number | null | undefined,
    planned: number | null | undefined
  ) {
    if (!actual || !planned) return ''
    const ratio = actual / planned
    if (ratio >= 0.9 && ratio <= 1.1) return 'text-success font-medium'
    if (ratio >= 0.8 && ratio <= 1.2) return 'text-warning'
    return 'text-error'
  }
</script>
