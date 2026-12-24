import { shouldHideAssistantBubble } from './chat-message-state'

const ACTIVE_TURN_STATUSES = ['RECEIVED', 'QUEUED', 'RUNNING', 'STREAMING', 'WAITING_FOR_TOOLS']
const TERMINAL_TURN_STATUSES = ['COMPLETED', 'FAILED', 'INTERRUPTED', 'CANCELLED']

export type ChatTextDelta = {
  turnId: string
  messageId: string
  textDelta: string
  status?: string
  /** Length of the answer once this piece is added. */
  textLength?: number
  /** Changes when the server starts the answer again. */
  runId?: string
}

const turnStatus = (message: any) => String(message?.metadata?.turnStatus || '')
const textOf = (message: any) =>
  typeof message?.content === 'string' && message.content.trim() ? message.content : ''
const nonTextParts = (message: any) =>
  (Array.isArray(message?.parts) ? message.parts : []).filter((part: any) => part?.type !== 'text')

export const isActiveTurnStatus = (status: unknown) => ACTIVE_TURN_STATUSES.includes(String(status))
export const isTerminalTurnStatus = (status: unknown) =>
  TERMINAL_TURN_STATUSES.includes(String(status))

/** The question also carries the status of its turn, so a turn counts before its answer exists. */
export function hasActiveChatTurn(messages: any[]) {
  const finishedTurnIds = new Set(
    messages
      .filter(
        (message) => message?.role === 'assistant' && isTerminalTurnStatus(turnStatus(message))
      )
      .map((message) => message.metadata?.turnId)
      .filter(Boolean)
  )
  return messages.some(
    (message) =>
      isActiveTurnStatus(turnStatus(message)) &&
      !message.metadata?.syntheticTyping &&
      !finishedTurnIds.has(message.metadata?.turnId)
  )
}

function isOtherRun(existing: any, incoming: any) {
  const existingRunId = existing?.metadata?.runId
  const incomingRunId = incoming?.metadata?.runId
  return !!existingRunId && !!incomingRunId && existingRunId !== incomingRunId
}

/** Realtime events and reloads can arrive in any order, so an older copy must not undo a newer one. */
export function mergeRealtimeMessage(existing: any, incoming: any) {
  if (incoming?.role !== 'assistant' || isOtherRun(existing, incoming)) return incoming

  const incomingIsTerminal = isTerminalTurnStatus(turnStatus(incoming))
  if (isTerminalTurnStatus(turnStatus(existing)) && !incomingIsTerminal) return existing
  if (incomingIsTerminal || !isActiveTurnStatus(turnStatus(existing))) return incoming

  const existingText = textOf(existing)
  if (existingText.length <= textOf(incoming).length) return incoming

  const incomingParts = nonTextParts(incoming)
  return {
    ...incoming,
    content: existingText,
    parts: [
      ...(incomingParts.length > 0 ? incomingParts : nonTextParts(existing)),
      { type: 'text', text: existingText }
    ],
    metadata: { ...existing.metadata, ...incoming.metadata, turnStatus: turnStatus(existing) }
  }
}

/**
 * Applies a reload. `isUnsaved` tells which local messages the server may not have returned yet;
 * all others that are missing were removed there.
 */
export function mergeLoadedMessages(
  existingMessages: any[],
  loadedMessages: any[],
  isUnsaved: (message: any) => boolean = () => false
) {
  const existingById = new Map(existingMessages.map((message) => [message?.id, message]))
  const loadedIds = new Set(loadedMessages.map((message) => message?.id))
  return [
    ...loadedMessages.map((loaded) => {
      const existing = existingById.get(loaded?.id)
      return existing ? mergeRealtimeMessage(existing, loaded) : loaded
    }),
    ...existingMessages.filter((message) => !loadedIds.has(message?.id) && isUnsaved(message))
  ]
}

/** Adds a piece of text to its answer. Returns the same list when there is nothing to add. */
export function applyChatTextDelta(messages: any[], event: ChatTextDelta) {
  const index = messages.findIndex((message) => message?.id === event.messageId)
  const existing = messages[index]
  const isNewRun = isOtherRun(existing, { metadata: { runId: event.runId } })
  if (existing && !isNewRun && isTerminalTurnStatus(turnStatus(existing))) return messages

  const text = isNewRun ? '' : textOf(existing)
  const start =
    event.textLength === undefined ? text.length : event.textLength - event.textDelta.length
  // A piece is missing in between. The next full message brings it.
  if (start > text.length) return messages
  const addition = event.textDelta.slice(text.length - start)
  if (!addition) return messages

  const content = text + addition
  const next = {
    ...(existing ?? { id: event.messageId, role: 'assistant', createdAt: new Date() }),
    content,
    parts: [...(isNewRun ? [] : nonTextParts(existing)), { type: 'text', text: content }],
    metadata: {
      ...(existing ? existing.metadata : { isDraft: true }),
      turnId: event.turnId,
      turnStatus: event.status || 'STREAMING',
      ...(event.runId ? { runId: event.runId } : {})
    }
  }
  return existing
    ? messages.map((message, position) => (position === index ? next : message))
    : [...messages, next]
}

/** Sets the status of a turn on its messages, also when the turn ended without an answer. */
export function applyChatTurnStatus(
  messages: any[],
  turnId: string,
  status: string,
  failureReason?: string | null
) {
  return messages.map((message) =>
    message?.metadata?.turnId === turnId && turnStatus(message) !== status
      ? {
          ...message,
          metadata: {
            ...message.metadata,
            turnStatus: status,
            ...(failureReason ? { turnFailureReason: failureReason } : {})
          }
        }
      : message
  )
}

/** Whether an answer that is still being written is on the screen, so no placeholder is needed. */
export function hasVisibleActiveAnswer(messages: any[]) {
  return messages.some(
    (message) =>
      message?.role === 'assistant' &&
      isActiveTurnStatus(turnStatus(message)) &&
      !shouldHideAssistantBubble(message)
  )
}
