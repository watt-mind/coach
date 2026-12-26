import { isApprovalRequestPart, shouldHideAssistantBubble } from '~/utils/chat-message-state'
import { hasActiveChatTurn, isTerminalTurnStatus } from '~/utils/chat-realtime-merge'

const POLL_INTERVAL_MS = 1500
// A turn ends after three minutes at the latest; the rest is time in the queue.
const ANSWER_TIMEOUT_MS = 4 * 60 * 1000

/**
 * A small chat for one question at a time. The server answers in the background, so the reply to
 * the request never holds the answer: it is read from the room until the turn has ended.
 */
export function useQuickChat() {
  const roomId = ref('')
  const messages = ref<any[]>([])
  const isAnswering = ref(false)
  /** The answer waits for an approval, which only the full chat can give. */
  const needsApproval = computed(() => {
    const last = messages.value.at(-1)
    return (
      !isAnswering.value && last?.role === 'assistant' && !!last.parts?.some(isApprovalRequestPart)
    )
  })
  let session = 0

  const reset = () => {
    session++
    roomId.value = ''
    messages.value = []
    isAnswering.value = false
  }

  const waitForAnswer = async (questionId: string, isCurrent: () => boolean) => {
    const deadline = Date.now() + ANSWER_TIMEOUT_MS
    while (isCurrent() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
      if (!isCurrent()) return
      const loaded = await $fetch<any[], string & {}>('/api/chat/messages', {
        query: { roomId: roomId.value }
      }).catch(() => null)
      if (!isCurrent()) return
      const questionIndex = loaded?.findIndex((message) => message.id === questionId) ?? -1
      if (!loaded || questionIndex < 0) continue
      messages.value = loaded.filter(
        (message) =>
          message.role === 'user' ||
          (message.role === 'assistant' && !shouldHideAssistantBubble(message))
      )
      if (hasActiveChatTurn(loaded)) continue
      // An answer that failed can be hidden or missing, so the question's own status counts too.
      const { turnStatus, turnFailureReason } = loaded[questionIndex].metadata || {}
      const isAnswered = messages.value.at(-1)?.role === 'assistant'
      if (isAnswered) return
      if (isTerminalTurnStatus(turnStatus)) throw new Error(turnFailureReason || '')
    }
    if (isCurrent()) throw new Error('')
  }

  /** Sends a question and resolves once its answer is complete. Rejects when there is none. */
  const send = async (text: string) => {
    const current = ++session
    const isCurrent = () => current === session
    const question = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      parts: [{ type: 'text', text }]
    }
    isAnswering.value = true
    messages.value = [...messages.value, question]

    try {
      if (!roomId.value) {
        const room = await $fetch<{ roomId: string }, string & {}>('/api/chat/rooms', {
          method: 'POST'
        })
        if (!isCurrent()) return
        roomId.value = room.roomId
      }
      await $fetch<unknown, string & {}>('/api/chat/messages', {
        method: 'POST',
        body: { roomId: roomId.value, messages: [question] },
        responseType: 'text'
      })
      await waitForAnswer(question.id, isCurrent)
    } catch (error) {
      if (!isCurrent()) return
      messages.value = messages.value.filter((message) => message.id !== question.id)
      throw error
    } finally {
      if (isCurrent()) isAnswering.value = false
    }
  }

  onScopeDispose(() => {
    session++
  })

  return { roomId, messages, isAnswering, needsApproval, send, reset }
}
