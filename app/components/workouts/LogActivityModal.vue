<template>
  <UModal
    v-model:open="isOpen"
    :title="t('log_title')"
    :description="t('log_description')"
    :dismissible="!saving"
  >
    <template #body>
      <form :id="formId" novalidate @submit.prevent="save">
        <!-- Success resets the form, so nothing new is typed into it while it is sent. -->
        <fieldset :disabled="saving" class="min-w-0">
          <ManualWorkoutFields v-model="draft" :errors="errors">
            <UFormField :label="t('editor_activity_type')" required>
              <USelectMenu
                v-model="type"
                :items="typeOptions"
                value-key="value"
                label-key="label"
                class="w-full"
              />
            </UFormField>

            <div class="grid grid-cols-2 gap-4">
              <UFormField
                :label="t('editor_date')"
                :error="isFutureDay ? t('log_future_day') : undefined"
                required
              >
                <UInput v-model="day" type="date" :max="today" class="w-full" />
              </UFormField>
              <UFormField
                :label="t('editor_start_time')"
                :error="isSkippedTime ? t('log_skipped_time') : undefined"
              >
                <UInput v-model="startTime" type="time" class="w-full" />
              </UFormField>
            </div>
          </ManualWorkoutFields>
        </fieldset>
      </form>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          :label="t('editor_cancel')"
          :disabled="saving"
          @click="isOpen = false"
        />
        <UButton
          type="submit"
          :form="formId"
          :label="t('log_title')"
          :loading="saving"
          :disabled="!canSave"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import ManualWorkoutFields from '~/components/workouts/ManualWorkoutFields.vue'
  import { useManualWorkout } from '~/composables/useManualWorkout'
  import { useWorkoutTypeOptions } from '~/composables/useWorkoutTypeOptions'
  import { localTimeInstant } from '~/utils/local-time'

  const props = defineProps<{
    /** The day it opens with, as YYYY-MM-DD; today when there is none. */
    date?: string | null
    /** The sport it opens with, such as that of the latest workout. */
    defaultType?: string | null
  }>()
  const emit = defineEmits<{ created: [] }>()
  const isOpen = defineModel<boolean>('open', { default: false })

  const { t } = useTranslate('workout')
  const { serverError } = useServerMessage()
  const { dayKey: today, timezone } = useAthleteDay()
  const toast = useToast()
  const formId = useId()
  const typeOptions = useWorkoutTypeOptions()

  const type = ref('Ride')
  const { draft, values, errors, isValid, withEntryId, reset } = useManualWorkout(() => type.value)
  const day = ref('')
  const startTime = ref('')
  const saving = ref(false)

  // A year of five digits sorts before this one
  const isFutureDay = computed(() => day.value.length > 10 || day.value > today.value)
  // Null without a time, and for one the clocks skip on that day
  const startInstant = computed(() =>
    day.value && startTime.value
      ? localTimeInstant(day.value, `${startTime.value}:00`, timezone.value)
      : null
  )
  const isSkippedTime = computed(() => Boolean(day.value && startTime.value && !startInstant.value))
  const canSave = computed(
    () => isValid.value && Boolean(day.value) && !isFutureDay.value && !isSkippedTime.value
  )

  watch(
    isOpen,
    (open) => {
      if (!open) return
      reset()
      const known = typeOptions.value.find(({ value }) => value === props.defaultType)
      if (known) type.value = known.value
      day.value = props.date || today.value
      startTime.value = ''
    },
    { immediate: true }
  )

  async function save() {
    if (!canSave.value || saving.value) return
    saving.value = true
    try {
      await $fetch<any, string & {}>('/api/workouts/manual', {
        method: 'POST',
        body: withEntryId({
          ...values.value,
          type: type.value,
          // Without a time, the server puts the workout on the day in the athlete's timezone.
          date: startInstant.value?.toISOString() ?? day.value
        })
      })
      toast.add({ title: t.value('log_created'), color: 'success' })
      isOpen.value = false
      // A second click while the dialog closes finds nothing to save.
      reset()
      emit('created')
    } catch (error: any) {
      console.error('Error logging activity:', error)
      toast.add({
        title: t.value('editor_update_failed'),
        description: serverError(error) || t.value('editor_update_failed_desc'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
