<template>
  <div class="flex items-center gap-1">
    <!-- Thumbs Up -->
    <UTooltip :text="t('ai_feedback_helpful')">
      <UButton
        :aria-label="t('ai_feedback_helpful')"
        :color="feedback === 'THUMBS_UP' ? 'success' : 'neutral'"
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
            name="i-heroicons-hand-thumb-up-solid"
            class="w-4 h-4 text-green-600"
          />
          <template v-else>
            <UIcon name="i-heroicons-hand-thumb-up" class="w-4 h-4 group-hover/up:hidden" />
            <UIcon
              name="i-heroicons-hand-thumb-up-solid"
              class="w-4 h-4 hidden group-hover/up:block text-green-600"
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
            name="i-heroicons-hand-thumb-down-solid"
            class="w-4 h-4 text-red-600"
          />
          <template v-else>
            <UIcon name="i-heroicons-hand-thumb-down" class="w-4 h-4 group-hover/down:hidden" />
            <UIcon
              name="i-heroicons-hand-thumb-down-solid"
              class="w-4 h-4 hidden group-hover/down:block text-red-600"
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
          <UIcon name="i-heroicons-document-text" class="w-4 h-4 group-hover/log:hidden" />
          <UIcon
            name="i-heroicons-document-text-solid"
            class="w-4 h-4 hidden group-hover/log:block text-primary-500"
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
          @submit="isModalOpen = false"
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

  const feedback = ref(props.initialFeedback)
  const feedbackText = ref(props.initialFeedbackText || '')
  const isModalOpen = ref(false)
  const loading = ref<string | null>(null)
  const { trackAiFeedback, trackAiLogView } = useAnalytics()
  const { gtag } = useGtag()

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

      // Track feedback submission
      trackAiFeedback(type === 'THUMBS_UP' ? 'positive' : 'negative', 'ai_response')
    } catch (e) {
      console.error('Failed to submit feedback', e)
    } finally {
      loading.value = null
    }
  }

  function handleThumbsDown() {
    submitFeedback('THUMBS_DOWN')
    isModalOpen.value = true
  }
</script>
