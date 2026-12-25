const TERMINAL_FAILURE_STATUSES = new Set(['INTERRUPTED', 'FAILED'])

function getTextParts(message: any) {
  if (!Array.isArray(message?.parts)) {
    if (typeof message?.content === 'string') {
      return [{ type: 'text', text: message.content }]
    }
    return []
  }

  return message.parts.filter((part: any) => part?.type === 'text')
}

export function hasMeaningfulAssistantText(message: any) {
  return getTextParts(message).some(
    (part: any) => typeof part?.text === 'string' && part.text.trim().length > 0
  )
}

export function hasVisibleAssistantArtifacts(message: any) {
  if (message?.role !== 'assistant') return false
  if (hasMeaningfulAssistantText(message)) return true

  const parts = Array.isArray(message?.parts) ? message.parts : []
  if (parts.some((part: any) => part?.type && part.type !== 'text')) {
    return true
  }

  const metadata = (message?.metadata || {}) as Record<string, any>
  return (
    (Array.isArray(metadata.toolCalls) && metadata.toolCalls.length > 0) ||
    (Array.isArray(metadata.toolApprovals) && metadata.toolApprovals.length > 0) ||
    (Array.isArray(metadata.toolResults) && metadata.toolResults.length > 0)
  )
}

export function shouldHideAssistantBubble(message: any) {
  if (message?.role !== 'assistant') return false

  const metadata = (message?.metadata || {}) as Record<string, any>
  if (hasVisibleAssistantArtifacts(message)) return false

  if (metadata.hiddenBecauseEmptyFailure) {
    return true
  }

  return !!metadata.hideUntilContent
}

export function shouldShowAssistantStatusRow(message: any) {
  if (message?.role !== 'assistant') return false

  const metadata = (message?.metadata || {}) as Record<string, any>
  return TERMINAL_FAILURE_STATUSES.has(String(metadata.turnStatus || ''))
}

// The message list leaves out messages without parts, and with them the row about their failure.
const BLANK_PARTS = [{ type: 'text', text: '' }]

/**
 * Makes every failed turn visible, so the athlete sees the reason and can retry. A turn that failed
 * before it had an answer gets a stand-in for it, unless its message was retried already.
 */
export function showFailedTurns(messages: any[]) {
  const answeredTurnIds = new Set(
    messages
      .filter((message) => message?.role === 'assistant')
      .map((message) => message.metadata?.turnId)
  )
  const retriedIds = new Set(messages.map((message) => message?.metadata?.retriedFromMessageId))

  return messages.flatMap((message) => {
    if (shouldShowAssistantStatusRow(message) && !message.parts?.length) {
      return [{ ...message, parts: BLANK_PARTS }]
    }
    const { turnId, turnStatus, turnFailureReason } = message?.metadata || {}
    if (
      !turnId ||
      message.role === 'assistant' ||
      !TERMINAL_FAILURE_STATUSES.has(turnStatus) ||
      answeredTurnIds.has(turnId) ||
      retriedIds.has(message.id)
    ) {
      return [message]
    }
    answeredTurnIds.add(turnId)
    return [
      message,
      {
        id: `failure-${turnId}`,
        role: 'assistant',
        content: '',
        parts: BLANK_PARTS,
        createdAt: message.createdAt,
        metadata: { turnId, turnStatus, turnFailureReason, hideUntilContent: true }
      }
    ]
  })
}

/** Whether a scrolled list shows its end, give or take a few lines. */
export function isNearBottom(
  element: { scrollTop: number; scrollHeight: number; clientHeight: number },
  threshold = 100
) {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold
}

const toolStates = (message: any) =>
  (Array.isArray(message?.parts) ? message.parts : [])
    .filter((part: any) => part?.toolCallId || part?.approvalId)
    .map((part: any) => `${part.toolCallId || part.approvalId}:${part.state || part.type}`)
    .join('\n')

const fileUrls = (message: any) =>
  (Array.isArray(message?.parts) ? message.parts : [])
    .filter((part: any) => part?.type === 'file')
    .map((part: any) => part.url)
    .join('\n')

export function areMessageListsEquivalent(left: any[], right: any[]) {
  if (left.length !== right.length) return false

  for (let index = 0; index < left.length; index += 1) {
    const leftMessage = left[index]
    const rightMessage = right[index]

    if (
      leftMessage?.id !== rightMessage?.id ||
      leftMessage?.role !== rightMessage?.role ||
      leftMessage?.content !== rightMessage?.content ||
      String(leftMessage?.createdAt || '') !== String(rightMessage?.createdAt || '')
    ) {
      return false
    }

    if (
      JSON.stringify(leftMessage?.metadata || {}) !== JSON.stringify(rightMessage?.metadata || {})
    ) {
      return false
    }

    if (toolStates(leftMessage) !== toolStates(rightMessage)) {
      return false
    }

    // A file's address expires, so a new one has to reach the page.
    if (fileUrls(leftMessage) !== fileUrls(rightMessage)) {
      return false
    }
  }

  return true
}
