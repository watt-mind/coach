<template>
  <div class="flex items-center gap-1">
    <!-- Thumbs Up -->
    <UTooltip :text="t('ai_feedback_helpful')">
      <UButton
        :aria-label="t('ai_feedback_helpful')"
        :color="feedback === 'THUMBS_UP' ? 'success' : 'neutral'"
        :aria-pressed="feedback === 'THUMBS_UP'"
        variant="ghost"
        size="xs"
        class="group/up"
        :loading="loading === 'THUMBS_UP'"
        @click="
          () => {
            void submitFeedback('THUMBS_UP')
          }
        "
      >
        <template #leading>
          <UIcon
            v-if="feedback === 'THUMBS_UP'"
            name="i-ph-thumbs-up-bold"
            class="w-4 h-4 text-muted"
          />
          <template v-else>
            <UIcon name="i-ph-thumbs-up-bold" class="w-4 h-4 group-hover/up:hidden" />
            <UIcon
              name="i-ph-thumbs-up-bold"
              class="w-4 h-4 hidden group-hover/up:block text-success"
            />
          </template>
        </template>
      </UButton>
    </UTooltip>

    <!-- Thumbs Down -->
    <UTooltip :text="t('ai_feedback_not_helpful')">
      <UButton
        :aria-label="t('ai_feedback_not_helpful')"
        :color="feedback === 'THUMBS_DOWN' ? 'error' : 'neutral'"
        :aria-pressed="feedback === 'THUMBS_DOWN'"
        variant="ghost"
        size="xs"
        class="group/down"
        :loading="loading === 'THUMBS_DOWN'"
        @click="
          () => {
            void handleThumbsDown()
          }
        "
      >
        <template #leading>
          <UIcon
            v-if="feedback === 'THUMBS_DOWN'"
            name="i-ph-thumbs-down-bold"
            class="w-4 h-4 text-muted"
          />
          <template v-else>
            <UIcon name="i-ph-thumbs-down-bold" class="w-4 h-4 group-hover/down:hidden" />
            <UIcon
              name="i-ph-thumbs-down-bold"
              class="w-4 h-4 hidden group-hover/down:block text-error"
            />
          </template>
        </template>
      </UButton>
    </UTooltip>

    <!-- Usage Link -->
    <UTooltip v-if="llmUsageId && !hideUsageLink" :text="t('ai_feedback_view_log')">
      <UButton
        :aria-label="t('ai_feedback_view_log')"
        :to="`/ai/logs/${llmUsageId}`"
        color="neutral"
        variant="ghost"
        size="xs"
        target="_blank"
        class="group/log"
        @click="
          () => {
            void trackAiLogView()
          }
        "
      >
        <template #leading>
          <UIcon name="i-ph-file-text-bold" class="w-4 h-4 group-hover/log:hidden" />
          <UIcon
            name="i-ph-file-text-bold"
            class="w-4 h-4 hidden group-hover/log:block text-primary"
          />
        </template>
      </UButton>
    </UTooltip>

    <!-- Feedback Modal -->
    <UModal
      v-model:open="isModalOpen"
      :title="t('ai_feedback_modal_title')"
      :description="t('ai_feedback_modal_desc')"
    >
      <template #body>
        <AiFeedbackForm
          :llm-usage-id="llmUsageId"
          :initial-feedback-text="feedbackText"
          @cancel="isModalOpen = false"
          @submit="onTextSaved"
        />
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  const props = defineProps<{
    llmUsageId?: string
    initialFeedback?: string | null
    initialFeedbackText?: string | null
    hideUsageLink?: boolean
  }>()

  const emit = defineEmits<{
    (e: 'rated', rating: { feedback: string; feedbackText: string }): void
  }>()

  const feedback = ref(props.initialFeedback)
  const feedbackText = ref(props.initialFeedbackText || '')
  // The answer can be replaced, or rated in another place on the page.
  watch(
    [() => props.llmUsageId, () => props.initialFeedback, () => props.initialFeedbackText],
    () => {
      feedback.value = props.initialFeedback
      feedbackText.value = props.initialFeedbackText || ''
    }
  )
  const isModalOpen = ref(false)
  const loading = ref<string | null>(null)
  const { trackAiFeedback, trackAiLogView } = useAnalytics()

  async function submitFeedback(type: 'THUMBS_UP' | 'THUMBS_DOWN', text?: string) {
    if (!props.llmUsageId) return

    loading.value = type
    try {
      await $fetch<any, string & {}>('/api/llm/feedback', {
        method: 'POST',
        body: {
          llmUsageId: props.llmUsageId,
          feedback: type,
          feedbackText: text
        }
      })
      feedback.value = type
      emit('rated', { feedback: type, feedbackText: feedbackText.value })

      // Track feedback submission
      trackAiFeedback(type === 'THUMBS_UP' ? 'positive' : 'negative', 'ai_response')
    } catch (e) {
      console.error('Failed to submit feedback', e)
    } finally {
      loading.value = null
    }
  }

  function onTextSaved(text: string) {
    isModalOpen.value = false
    feedback.value = 'THUMBS_DOWN'
    feedbackText.value = text
    emit('rated', { feedback: 'THUMBS_DOWN', feedbackText: text })
  }

  function handleThumbsDown() {
    submitFeedback('THUMBS_DOWN')
    isModalOpen.value = true
  }
</script>
