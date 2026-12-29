import { useTranslate } from '@tolgee/vue'

export function useAiFeedback() {
  const toast = useToast()
  const { t } = useTranslate('common')

  async function saveFeedback(body: {
    llmUsageId?: string
    roomId?: string
    feedback: 'THUMBS_UP' | 'THUMBS_DOWN'
    feedbackText?: string
  }) {
    try {
      await $fetch('/api/llm/feedback', { method: 'POST', body })
      return true
    } catch {
      toast.add({
        title: t.value('ai_feedback_failed'),
        description: t.value('please_try_again'),
        color: 'error'
      })
      return false
    }
  }

  return { saveFeedback }
}
