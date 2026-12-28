<template>
  <UModal
    v-model:open="isOpen"
    :title="t('training_recommendation_refine_modal_title')"
    :description="t('training_recommendation_refine_modal_description')"
    :ui="{ content: 'sm:max-w-lg' }"
  >
    <template #body>
      <div class="space-y-4">
        <QuotaMeter operation="activity_recommendation" />
        <UFormField
          :label="t('training_recommendation_refine_modal_feedback_label')"
          name="feedback"
          :help="t('training_recommendation_refine_modal_feedback_help')"
        >
          <UTextarea
            v-model="feedback"
            :placeholder="t('training_recommendation_refine_modal_feedback_placeholder')"
            :rows="5"
            autofocus
            :disabled="loading"
            class="w-full"
          />
        </UFormField>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-3 w-full">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isOpen = false
            }
          "
          >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
        >
        <UButton
          color="primary"
          variant="solid"
          class="px-6"
          :loading="loading"
          icon="i-ph-arrows-clockwise-bold"
          @click="
            () => {
              void submit()
            }
          "
        >
          {{
            feedback.trim()
              ? t('training_recommendation_refine_modal_refine_button')
              : t('training_recommendation_refine_modal_refresh_button')
          }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')

  const props = defineProps<{
    open: boolean
    loading?: boolean
    /** The text has not reached the server yet, so opening the dialog again must not drop it. */
    keepDraft?: boolean
  }>()

  const emit = defineEmits(['update:open', 'submit'])

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value)
  })

  const feedback = ref('')
  watch(isOpen, (open) => {
    if (open && !props.keepDraft) feedback.value = ''
  })

  function submit() {
    emit('submit', feedback.value)
  }
</script>
