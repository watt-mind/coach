<template>
  <UModal
    v-model:open="isOpen"
    :title="t('editor_title')"
    :description="t('editor_description')"
    :ui="{ content: 'sm:max-w-2xl', footer: 'flex-wrap' }"
  >
    <template #body>
      <UForm
        :id="formId"
        :schema="schema"
        :validate="validateValues"
        :state="state"
        class="space-y-8"
        @submit="onSubmit"
      >
        <!-- Section: Basic Info -->
        <section class="space-y-4">
          <div class="flex items-center gap-2 mb-4 border-b border-default pb-2">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('editor_section_details') }}
            </h4>
          </div>

          <UFormField :label="t('editor_activity_title')" name="title" required>
            <UInput
              v-model="state.title"
              :placeholder="t('editor_activity_title_placeholder')"
              size="lg"
              class="w-full"
            />
          </UFormField>

          <UFormField :label="t('editor_activity_type')" name="type" required>
            <USelectMenu
              v-model="state.type as any"
              :items="activityOptions"
              value-key="value"
              label-key="label"
              searchable
              :placeholder="t('editor_activity_type_placeholder')"
              size="lg"
              class="w-full"
            />
          </UFormField>

          <UFormField
            :label="t('editor_local_tags')"
            name="localTags"
            :description="t('editor_local_tags_help')"
          >
            <UInputTags
              v-model="localTags"
              :placeholder="t('editor_local_tags_placeholder')"
              size="lg"
              color="neutral"
              variant="outline"
              class="w-full"
            />
          </UFormField>

          <div v-if="intervalsTags.length > 0" class="space-y-2">
            <div class="text-xs font-medium text-muted">
              {{ t('editor_intervals_tags') }}
            </div>
            <div class="flex flex-wrap gap-2">
              <UBadge
                v-for="tag in intervalsTags"
                :key="tag"
                color="neutral"
                variant="subtle"
                size="sm"
                class="font-semibold lowercase"
              >
                {{ tag }}
              </UBadge>
            </div>
            <p class="text-xs font-medium text-muted">
              {{ t('editor_intervals_tags_hint') }}
            </p>
          </div>
        </section>

        <!-- Section: Time & Distance -->
        <section class="space-y-4">
          <div class="flex items-center gap-2 mb-4 border-b border-default pb-2">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('editor_section_time') }}
            </h4>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <UFormField :label="t('editor_date')" name="date" required>
              <UInput v-model="state.date" type="date" size="lg" class="w-full" />
            </UFormField>

            <UFormField :label="t('editor_start_time')" name="startTime">
              <UInput v-model="state.startTime" type="time" size="lg" class="w-full" />
            </UFormField>

            <UFormField :label="t('editor_duration')" name="duration" class="md:col-span-2">
              <div class="flex gap-2 items-center">
                <UInput
                  v-model.number="durationHours"
                  type="number"
                  placeholder="0"
                  :min="0"
                  size="lg"
                  class="w-24"
                >
                  <template #trailing>
                    <span class="text-xs font-semibold text-muted">h</span>
                  </template>
                </UInput>
                <UInput
                  v-model.number="durationMinutes"
                  type="number"
                  placeholder="0"
                  :min="0"
                  :max="59"
                  size="lg"
                  class="w-24"
                >
                  <template #trailing>
                    <span class="text-xs font-semibold text-muted">m</span>
                  </template>
                </UInput>
                <UInput
                  v-model.number="durationSeconds"
                  type="number"
                  placeholder="0"
                  :min="0"
                  :max="59"
                  size="lg"
                  class="w-24"
                >
                  <template #trailing>
                    <span class="text-xs font-semibold text-muted">s</span>
                  </template>
                </UInput>
              </div>
            </UFormField>

            <UFormField :label="t('editor_distance')" name="distanceKm">
              <UInput
                v-model.number.nullable="state.distanceKm"
                type="number"
                step="0.01"
                placeholder="0.00"
                size="lg"
                class="w-full"
              >
                <template #trailing>
                  <span class="text-xs font-semibold text-muted">{{ distanceUnit }}</span>
                </template>
              </UInput>
            </UFormField>

            <UFormField :label="t('editor_elevation')" name="elevationGain">
              <UInput
                v-model.number.nullable="state.elevationGain"
                type="number"
                placeholder="0"
                size="lg"
                class="w-full"
              >
                <template #trailing>
                  <span class="text-xs font-semibold text-muted">{{ elevationUnit }}</span>
                </template>
              </UInput>
            </UFormField>
          </div>
        </section>

        <!-- Section: Impact & Load -->
        <section class="space-y-4">
          <div class="flex items-center gap-2 mb-4 border-b border-default pb-2">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('editor_section_impact') }}
            </h4>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <UFormField
              :label="t('editor_training_load')"
              name="trainingLoad"
              :description="t('editor_training_load_help')"
            >
              <UInput
                v-model.number.nullable="state.trainingLoad"
                type="number"
                step="1"
                placeholder="0"
                size="lg"
                class="w-full"
              >
                <template #trailing>
                  <UButton
                    color="neutral"
                    variant="link"
                    size="xs"
                    icon="i-ph-sparkle-bold"
                    @click="
                      () => {
                        void estimateTSS()
                      }
                    "
                  >
                    {{ t('editor_estimate') }}
                  </UButton>
                </template>
              </UInput>
            </UFormField>

            <UFormField
              :label="t('editor_calories')"
              name="calories"
              :description="t('editor_calories_help')"
            >
              <UInput
                v-model.number.nullable="state.calories"
                type="number"
                placeholder="0"
                size="lg"
                class="w-full"
              >
                <template #trailing>
                  <UButton
                    color="neutral"
                    variant="link"
                    size="xs"
                    icon="i-ph-sparkle-bold"
                    @click="
                      () => {
                        void estimateCalories()
                      }
                    "
                  >
                    {{ t('editor_estimate') }}
                  </UButton>
                </template>
              </UInput>
            </UFormField>
          </div>
        </section>

        <!-- Section: Custom Metrics -->
        <section v-if="customFieldDefinitions.length > 0" class="space-y-4">
          <div class="flex items-center gap-2 mb-4 border-b border-default pb-2">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('editor_section_custom') }}
            </h4>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <UFormField
              v-for="field in customFieldDefinitions"
              :key="field.id"
              :label="field.label"
              :help="field.unit ? t('editor_custom_unit', { unit: field.unit }) : undefined"
            >
              <UInput
                v-if="field.dataType === 'NUMBER'"
                v-model.number="customMetrics[field.fieldKey]"
                type="number"
                class="w-full"
                size="lg"
              />
              <UInput
                v-else-if="field.dataType === 'STRING'"
                v-model="customMetrics[field.fieldKey]"
                class="w-full"
                size="lg"
              />
              <UCheckbox
                v-else-if="field.dataType === 'BOOLEAN'"
                v-model="customMetrics[field.fieldKey]"
              />
            </UFormField>
          </div>
        </section>

        <!-- Section: Additional Info -->
        <section class="space-y-4">
          <div class="flex items-center gap-2 mb-4 border-b border-default pb-2">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('editor_section_additional') }}
            </h4>
          </div>

          <UFormField :label="t('editor_notes')" name="description">
            <UTextarea
              v-model="state.description"
              :placeholder="t('editor_notes_placeholder')"
              :rows="4"
              size="lg"
              class="w-full"
            />
          </UFormField>
        </section>
      </UForm>
    </template>

    <template #footer>
      <UButton
        :aria-label="t('editor_delete')"
        color="error"
        variant="ghost"
        icon="i-ph-trash-bold"
        class="me-auto"
        @click="
          () => {
            void $emit('delete')
          }
        "
      >
        <span class="hidden sm:inline">{{ t('editor_delete') }}</span>
      </UButton>
      <UButton
        :label="t('editor_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isOpen = false
          }
        "
      />
      <UButton
        type="submit"
        :form="formId"
        :label="t('editor_save')"
        color="primary"
        :loading="saving"
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { tagChanges } from '~/utils/tag-changes'
  import { localTimeInstant } from '~/utils/local-time'
  import { getEffectiveTss } from '#shared/training-load'
  import { useTranslate } from '@tolgee/vue'
  import { z } from 'zod'
  import {
    isPossibleSpeed,
    isWithinWorkoutLimit,
    WORKOUT_LIMITS,
    type LimitedWorkoutField
  } from '#shared/workout-limits'
  import { useWorkoutTypeOptions } from '~/composables/useWorkoutTypeOptions'
  import { convertDistance } from '~/utils/metrics'
  import {
    distanceInputToKm,
    elevationInputToMeters,
    elevationInputValue
  } from '~/utils/display-units'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')

  const props = defineProps<{
    workout: any
  }>()

  const emit = defineEmits(['updated', 'delete'])

  const isOpen = defineModel<boolean>('open', { default: false })
  const saving = ref(false)
  const formId = useId()
  const toast = useToast()
  const { formatUserDate, timezone, getUserDateFromLocal } = useFormat()
  const { units, distanceUnit, elevationUnit } = useDistanceUnits()
  const workoutTypeOptions = useWorkoutTypeOptions()

  function storedDistanceInput(meters: number | null | undefined) {
    return meters == null ? null : Number(convertDistance(meters, units.value).toFixed(2))
  }

  // An emptied number input holds an empty text.
  const optionalNumber = z.preprocess(
    (value) => (value === '' ? null : value),
    z.number().nullable().optional()
  )

  const schema = computed(() => {
    return z.object({
      title: z.string().min(1, t.value('editor_error_title_required')),
      type: z.string().min(1, t.value('editor_error_type_required')),
      date: z.string().min(1, t.value('editor_error_date_required')),
      startTime: z.string().optional(),
      description: z.string().optional().nullable(),
      distanceKm: optionalNumber,
      trainingLoad: optionalNumber,
      calories: optionalNumber,
      elevationGain: optionalNumber
    })
  })

  /** Impossible values, except the ones the workout had already: those must not block other edits. */
  function validateValues() {
    const errors: { name: string; message: string }[] = []
    const parts = [durationHours.value, durationMinutes.value, durationSeconds.value].map(Number)
    if (
      enteredSeconds() !== loaded.seconds &&
      (parts.some((part) => part < 0) || !isWithinWorkoutLimit('durationSec', enteredSeconds()))
    ) {
      errors.push({ name: 'duration', message: t.value('editor_error_duration') })
    }

    const check = (
      name: 'distanceKm' | 'trainingLoad' | 'calories' | 'elevationGain',
      stored: number | null | undefined,
      field: LimitedWorkoutField,
      shown: (value: number) => number = (value) => value,
      // Set where the entered value is compared in stored units, not with the rounded limits.
      toStored?: (value: number) => number
    ) => {
      const value: unknown = state[name]
      if (value === null || value === undefined || value === '' || value === stored) return
      const { min, max } = WORKOUT_LIMITS[field]
      const isWithin = toStored
        ? isWithinWorkoutLimit(field, toStored(Number(value)))
        : Number(value) >= shown(min) && Number(value) <= shown(max)
      if (isWithin) return
      errors.push({
        name,
        message: t.value('editor_error_number_range', {
          min: formatNumber(shown(min)),
          max: formatNumber(shown(max))
        })
      })
    }
    const { workout } = props
    check(
      'distanceKm',
      loaded.distance,
      'distanceMeters',
      (meters) => Math.floor(convertDistance(meters, units.value)),
      (value) => distanceInputToKm(value, units.value)! * 1000
    )
    const isDistanceKept = state.distanceKm === loaded.distance
    // An untouched field shows a rounded value of what stays stored.
    const meters = isDistanceKept
      ? workout?.distanceMeters
      : (distanceInputToKm(state.distanceKm, units.value) ?? 0) * 1000
    if (
      !errors.length &&
      !(isDistanceKept && enteredSeconds() === loaded.seconds) &&
      !isPossibleSpeed(state.type, meters, enteredSeconds())
    ) {
      errors.push({ name: 'distanceKm', message: t.value('editor_error_speed') })
    }
    check('trainingLoad', loaded.load as number | null, 'tss')
    check('calories', loaded.calories as number | null, 'calories')
    check(
      'elevationGain',
      loaded.elevation,
      'elevationGain',
      (meters) => elevationInputValue(meters, units.value) ?? 0
    )
    return errors
  }

  interface State {
    title: string
    type: string
    date: string
    startTime: string
    description: string
    distanceKm: number | null
    trainingLoad: number | null
    calories: number | null
    elevationGain: number | null
  }

  const state = reactive<State>({
    title: '',
    type: '',
    date: '',
    startTime: '',
    description: '',
    distanceKm: null,
    trainingLoad: null,
    calories: null,
    elevationGain: null
  })

  const durationHours = ref(0)
  const durationMinutes = ref(0)
  const durationSeconds = ref(0)
  const localTags = ref<string[]>([])
  const customMetrics = ref<Record<string, any>>({})
  const customFieldDefinitions = ref<any[]>([])

  const activityOptions = computed(() => [
    // Only offered for a workout that an older import stored as `Ski`.
    ...(props.workout?.type === 'Ski' ? [{ label: t.value('editor_type_ski'), value: 'Ski' }] : []),
    ...workoutTypeOptions.value
  ])

  const splitWorkoutTags = (tags: unknown) => {
    const values = Array.isArray(tags)
      ? tags.filter((tag): tag is string => typeof tag === 'string')
      : []

    return {
      intervals: values.filter((tag) => tag.startsWith('icu:')),
      local: values.filter((tag) => !tag.startsWith('icu:'))
    }
  }

  const intervalsTags = computed(() => splitWorkoutTags(props.workout?.tags).intervals)
  const normalizedLocalTags = computed(() =>
    Array.from(
      new Set(
        localTags.value
          .map((tag) => tag.trim().replace(/\s+/g, ' ').toLowerCase())
          .filter((tag) => tag.length > 0 && !tag.startsWith('icu:'))
      )
    )
  )

  const formValues = () => ({
    title: state.title,
    type: state.type,
    start: `${state.date} ${state.startTime}`,
    description: state.description,
    tags: [...normalizedLocalTags.value].sort().join('\n'),
    seconds: enteredSeconds(),
    distance: state.distanceKm,
    load: state.trainingLoad,
    calories: state.calories,
    elevation: state.elevationGain,
    customMetrics: { ...customMetrics.value }
  })
  // What the form was filled with. Only changed fields are sent: an import can have brought newer
  // values since, which an untouched field must not replace.
  let loaded = formValues()

  // Initialize state from props
  // The profile can arrive after the workout: show its values in the unit of the label.
  watch(units, () => {
    if (!props.workout) return
    state.distanceKm = storedDistanceInput(props.workout.distanceMeters)
    state.elevationGain = elevationInputValue(props.workout.elevationGain, units.value) ?? null
    loaded.distance = state.distanceKm
    loaded.elevation = state.elevationGain
  })

  // Also on each opening: the dialog stays mounted, and cancelled entries must not come back.
  watch(
    [() => props.workout, isOpen],
    ([newWorkout, open], [oldWorkout, wasOpen]) => {
      // The page reloads the workout when its analysis ends: an open form keeps what was typed.
      if (open && wasOpen && newWorkout?.id === oldWorkout?.id) return
      if (newWorkout && (open || newWorkout !== oldWorkout)) {
        state.title = newWorkout.title || ''
        state.type = newWorkout.type || 'Ride'
        state.description = newWorkout.description || ''
        state.distanceKm = storedDistanceInput(newWorkout.distanceMeters)
        state.trainingLoad = getEffectiveTss(newWorkout)
        state.calories = newWorkout.calories ?? null
        state.elevationGain = elevationInputValue(newWorkout.elevationGain, units.value) ?? null

        if (newWorkout.date) {
          // Use useFormat helper to get local date and time strings
          state.date = formatUserDate(newWorkout.date, timezone.value, 'yyyy-MM-dd')
          state.startTime = formatUserDate(newWorkout.date, timezone.value, 'HH:mm')
        }

        // Set duration
        if (newWorkout.durationSec) {
          durationHours.value = Math.floor(newWorkout.durationSec / 3600)
          durationMinutes.value = Math.floor((newWorkout.durationSec % 3600) / 60)
          durationSeconds.value = newWorkout.durationSec % 60
        } else {
          durationHours.value = 0
          durationMinutes.value = 0
          durationSeconds.value = 0
        }

        localTags.value = [...splitWorkoutTags(newWorkout.tags).local]
        customMetrics.value = newWorkout.customMetrics ? { ...newWorkout.customMetrics } : {}
        loaded = formValues()

        // Fetch Custom Field Definitions
        fetchCustomFields()
      }
    },
    { immediate: true }
  )

  async function fetchCustomFields() {
    try {
      const fieldsData = await $fetch<any, string & {}>('/api/analytics/fields/definitions')
      customFieldDefinitions.value = (fieldsData as any[]).filter((f) => f.entityType === 'WORKOUT')
    } catch (e) {
      console.error('Failed to fetch custom fields:', e)
    }
  }

  function enteredSeconds() {
    return (
      Number(durationHours.value) * 3600 +
      Number(durationMinutes.value) * 60 +
      Number(durationSeconds.value)
    )
  }

  function estimateTSS() {
    const totalMinutes =
      Number(durationHours.value) * 60 +
      Number(durationMinutes.value) +
      Number(durationSeconds.value) / 60
    if (totalMinutes <= 0) return

    const type = state.type.toLowerCase()
    const hourlyTss =
      type.includes('recovery') || type.includes('easy') || type.includes('walk')
        ? 30
        : type.includes('vo2') || type.includes('anaerobic')
          ? 85
          : type.includes('threshold') || type.includes('tempo') || type.includes('ride')
            ? 70
            : 50

    state.trainingLoad = Math.round((totalMinutes / 60) * hourlyTss)
    toast.add({
      title: t.value('editor_tss_estimated'),
      description: t.value('editor_estimate_basis', { type: state.type }),
      color: 'info'
    })
  }

  function estimateCalories() {
    const totalMinutes =
      Number(durationHours.value) * 60 +
      Number(durationMinutes.value) +
      Number(durationSeconds.value) / 60
    if (totalMinutes <= 0) return

    const type = state.type.toLowerCase()
    // Rough metabolic cost (kcal/min)
    let kcalPerMin = 10 // default
    if (type.includes('ride') || type.includes('cycle')) kcalPerMin = 12
    if (type.includes('run')) kcalPerMin = 14
    if (type.includes('swim')) kcalPerMin = 11
    if (type.includes('recovery') || type.includes('walk')) kcalPerMin = 5

    state.calories = Math.round(totalMinutes * kcalPerMin)
    toast.add({
      title: t.value('editor_calories_estimated'),
      description: t.value('editor_estimate_basis', { type: state.type }),
      color: 'info'
    })
  }

  async function onSubmit() {
    if (!props.workout?.id) return

    const kilometers = distanceInputToKm(state.distanceKm, units.value)
    const distanceMeters = kilometers === null ? null : Math.round(kilometers * 1000)

    // Reconstruct UTC date from local date and time strings
    // getUserDateFromLocal expects (dateStr: YYYY-MM-DD, timeStr: HH:mm:ss)
    const utcDate = getUserDateFromLocal(state.date, `${state.startTime || '00:00'}:00`)

    if (isNaN(utcDate.getTime())) {
      toast.add({
        title: t.value('editor_invalid_date'),
        description: t.value('editor_invalid_date_desc'),
        color: 'error'
      })
      return
    }

    const entered = formValues()
    const isChanged = (field: Exclude<keyof typeof loaded, 'customMetrics'>) =>
      entered[field] !== loaded[field]

    const start = localTimeInstant(state.date, `${state.startTime || '00:00'}:00`, timezone.value)
    if (isChanged('start') && !start) {
      toast.add({
        title: t.value('editor_invalid_date'),
        description: t.value('log_skipped_time'),
        color: 'error'
      })
      return
    }
    const changedMetrics = Object.fromEntries(
      Object.entries(entered.customMetrics).filter(
        ([key, value]) => value !== loaded.customMetrics[key]
      )
    )
    const enteredLoad = String(state.trainingLoad ?? '') ? Number(state.trainingLoad) : null

    const enteredElevation = elevationInputToMeters(
      state.elevationGain,
      units.value,
      props.workout.elevationGain
    )

    saving.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${props.workout.id}`, {
        method: 'PATCH',
        body: {
          ...(isChanged('title') && { title: state.title }),
          ...(isChanged('type') && { type: state.type }),
          ...(isChanged('start') && { date: start!.toISOString() }),
          ...(isChanged('description') && { description: state.description }),
          ...(isChanged('tags') &&
            tagChanges(loaded.tags.split('\n').filter(Boolean), normalizedLocalTags.value)),
          ...(isChanged('seconds') && { durationSec: entered.seconds }),
          ...(isChanged('distance') && { distanceMeters }),
          // Sync both for compatibility
          ...(isChanged('load') && { trainingLoad: enteredLoad, tss: enteredLoad }),
          ...(isChanged('calories') && {
            calories: String(state.calories ?? '') ? Math.round(Number(state.calories)) : null
          }),
          ...(isChanged('elevation') && {
            elevationGain: enteredElevation === null ? null : Math.round(enteredElevation)
          }),
          ...(Object.keys(changedMetrics).length > 0 && { customMetrics: changedMetrics })
        }
      })

      toast.add({
        title: t.value('editor_updated'),
        description: t.value('editor_updated_desc'),
        color: 'success'
      })

      emit('updated')
      isOpen.value = false
    } catch (e: any) {
      console.error('Failed to update workout:', e)
      toast.add({
        title: t.value('editor_update_failed'),
        description: serverError(e) || t.value('editor_update_failed_desc'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
