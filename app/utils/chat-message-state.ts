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

/** A line of the app itself in the chat. It has parts, because the list leaves out messages without. */
export function buildSystemNotice(systemNotice: string, text: string) {
  return {
    id: `notice-${systemNotice}`,
    role: 'assistant',
    content: text,
    parts: [{ type: 'text', text }],
    metadata: { systemNotice }
  }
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

/**
 * Cheap O(1) signature for auto-scrolling the message list. Avoids serializing the entire
 * conversation with JSON.stringify on every streaming text delta.
 */
export function buildChatScrollSignature(messages: any[], status: string, typing: boolean): string {
  const count = messages.length
  if (count === 0) {
    return `${status}|${typing ? 1 : 0}|0`
  }

  const last = messages[count - 1]
  const contentLen = typeof last?.content === 'string' ? last.content.length : 0
  const parts = Array.isArray(last?.parts) ? last.parts : []
  let partsTextLen = 0
  for (let i = 0; i < parts.length; i += 1) {
    const text = parts[i]?.text
    if (typeof text === 'string') {
      partsTextLen += text.length
    }
  }
  const lastPart = parts.length > 0 ? parts[parts.length - 1] : null
  const metadata = last?.metadata
  const turnStatus = metadata?.turnStatus || ''
  const toolCallsLen = Array.isArray(metadata?.toolCalls) ? metadata.toolCalls.length : 0
  const toolResultsLen = Array.isArray(metadata?.toolResults) ? metadata.toolResults.length : 0

  return [
    status,
    typing ? 1 : 0,
    count,
    last?.id || '',
    last?.role || '',
    contentLen,
    parts.length,
    partsTextLen,
    lastPart?.type || '',
    lastPart?.state || '',
    lastPart?.toolCallId || '',
    turnStatus,
    toolCallsLen,
    toolResultsLen
  ].join('|')
}

/** Tools report expected failures in their result, as in server/utils/chat/tool-execution.ts. */
export function isFailedToolResult(result: any) {
  if (!result || typeof result !== 'object') return false
  return result.success === false || (!!result.error && result.success !== true)
}

/**
 * A saved answer whose request ended before its turn began. Nothing was done with it, so the athlete
 * has to be able to answer again. Only messages from the server name their sender.
 */
const isUnprocessedAnswer = (message: any, part: any) =>
  part.type === 'tool-approval-response' && !!message.metadata?.senderId && !message.metadata.turnId

function findAnswer(messages: any[], approvalId: string) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'tool') continue
    const parts = message.parts || (Array.isArray(message.content) ? message.content : [])
    const part = parts.find(
      (part: any) =>
        (part.type === 'tool-result' || part.type === 'tool-approval-response') &&
        (part.toolCallId === approvalId || part.approvalId === approvalId)
    )
    if (part) return { message, part }
  }
  return null
}

/** The latest answer to an approval: a decision of the athlete, or how the approved action ended. */
export function findApprovalAnswer(messages: any[], approvalId: string) {
  const answer = findAnswer(messages, approvalId)
  return answer && !isUnprocessedAnswer(answer.message, answer.part) ? answer.part : null
}

/** The message of an answer that never got a turn. A new answer takes its place. */
export function findUnprocessedAnswerId(messages: any[], approvalId: string): string | null {
  const answer = findAnswer(messages, approvalId)
  return answer && isUnprocessedAnswer(answer.message, answer.part) ? answer.message.id : null
}

/** After a refusal the coach prepared an action again, which takes the place of the refused one. */
export function isApprovalReplaced(messages: any[], approvalId: string) {
  if (getApprovalFailure(messages, approvalId) === null) return false
  const turnId = findAnswer(messages, approvalId)?.message.metadata?.turnId
  return (
    !!turnId &&
    messages.some(
      (message) =>
        message?.role === 'assistant' &&
        message.metadata?.turnId === turnId &&
        !!message.parts?.some(isApprovalRequestPart)
    )
  )
}

/** Why an approved action was refused. The server accepts another approval for it. */
export function getApprovalFailure(messages: any[], approvalId: string): string | null {
  const answer = findApprovalAnswer(messages, approvalId)
  if (answer?.type !== 'tool-result' || !isFailedToolResult(answer.result)) return null
  const { error, message } = answer.result
  return [error, message].find((text) => typeof text === 'string' && text.trim()) || ''
}

/** A saved call always has the state of a finished one, so its result has to tell how it ended. */
export function getToolPartStatus(part: any, turnStatus?: unknown) {
  if (['error', 'output-error', 'output-denied'].includes(part?.state)) return 'error'
  if (part?.state !== 'result' && part?.state !== 'output-available') return 'loading'

  const result = part.result ?? part.output
  if (isFailedToolResult(result)) return 'error'
  // The result of a call that threw was not always saved.
  const isTurnOver = ['COMPLETED', 'FAILED', 'INTERRUPTED', 'CANCELLED'].includes(
    String(turnStatus || '')
  )
  return result === undefined && isTurnOver ? 'error' : 'success'
}

export const isApprovalRequestPart = (part: any) =>
  part?.type === 'tool-approval-request' ||
  (String(part?.type || '').startsWith('tool-') && part.state === 'approval-requested')
