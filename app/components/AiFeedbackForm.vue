<template>
  <div class="space-y-4">
    <div class="space-y-4">
      <p class="text-sm text-muted">{{ t('feedback_form_question') }}</p>
      <UTextarea
        v-model="feedbackText"
        :placeholder="t('feedback_form_placeholder')"
        :aria-label="t('feedback_form_placeholder')"
        autofocus
        class="w-full"
      />
    </div>

    <div class="flex justify-end gap-2 w-full">
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            void $emit('cancel')
          }
        "
        >{{ t('feedback_form_skip') }}</UButton
      >
      <UButton
        color="primary"
        :loading="loading"
        @click="
          () => {
            void submitTextFeedback()
          }
        "
        >{{ t('feedback_form_submit') }}</UButton
      >
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')
  const { saveFeedback } = useAiFeedback()

  const props = defineProps<{
    llmUsageId?: string
    roomId?: string
    initialFeedbackText?: string
  }>()

  const emit = defineEmits<{
    (e: 'cancel'): void
    (e: 'submit', feedbackText: string): void
  }>()

  const feedbackText = ref(props.initialFeedbackText || '')
  const loading = ref(false)

  async function submitTextFeedback() {
    if (!props.llmUsageId && !props.roomId) return

    loading.value = true
    try {
      const saved = await saveFeedback({
        llmUsageId: props.llmUsageId,
        roomId: props.roomId,
        feedback: 'THUMBS_DOWN',
        feedbackText: feedbackText.value
      })
      if (!saved) return
      emit('submit', feedbackText.value)
    } finally {
      loading.value = false
    }
  }
</script>
