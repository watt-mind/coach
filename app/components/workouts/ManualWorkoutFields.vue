<template>
  <div class="space-y-4">
    <UFormField :label="t('modal_field_title')" required>
      <UInput
        v-model="draft.title"
        aria-required="true"
        :placeholder="t('modal_title_placeholder')"
        class="w-full"
      />
    </UFormField>

    <slot />

    <UFormField :label="t('detail_duration_minutes')" :error="errors.durationMinutes" required>
      <UInput
        v-model="draft.durationMinutes"
        aria-required="true"
        type="number"
        min="0"
        step="any"
        placeholder="60"
        class="w-full"
      />
    </UFormField>

    <UFormField
      :label="t('modal_distance_unit', { unit: distanceUnit })"
      :error="errors.distanceKm"
    >
      <UInput
        v-model="draft.distanceKm"
        type="number"
        min="0"
        step="any"
        placeholder="10.5"
        class="w-full"
      />
    </UFormField>

    <UFormField :label="t('modal_tss_load')" :error="errors.tss">
      <UInput
        v-model="draft.tss"
        type="number"
        min="0"
        step="any"
        placeholder="85"
        class="w-full"
      />
    </UFormField>

    <UFormField :label="t('modal_rpe')" :error="errors.rpe">
      <UInput v-model="draft.rpe" type="number" min="1" max="10" placeholder="7" class="w-full" />
    </UFormField>

    <UFormField :label="t('modal_notes')">
      <UTextarea
        v-model="draft.notes"
        :placeholder="t('modal_notes_placeholder')"
        :rows="3"
        class="w-full"
      />
    </UFormField>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { ManualWorkoutDraft, ManualWorkoutErrors } from '~/composables/useManualWorkout'

  /** The inputs of `useManualWorkout`. The slot is for what else a dialog has to ask. */
  defineProps<{ errors: ManualWorkoutErrors }>()
  const draft = defineModel<ManualWorkoutDraft>({ required: true })

  const { t } = useTranslate('planned-workout')
  const { distanceUnit } = useDistanceUnits()
</script>
