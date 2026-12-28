import { CHAT_TURN_STATUS, isMutatingChatTool } from './turns'

function hasMeaningfulContent(content: unknown) {
  return typeof content === 'string' && content.trim().length > 0
}

export function hasVisibleAssistantMetadataArtifacts(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
  const normalized = metadata as Record<string, any>

  return (
    (Array.isArray(normalized.toolCalls) && normalized.toolCalls.length > 0) ||
    (Array.isArray(normalized.toolApprovals) && normalized.toolApprovals.length > 0) ||
    (Array.isArray(normalized.toolResults) && normalized.toolResults.length > 0)
  )
}

export function shouldExcludeAssistantMessageFromHistory(message: {
  senderId?: string | null
  content?: string | null
  metadata?: unknown
  turn?: {
    status?: string | null
  } | null
}) {
  if (message.senderId !== 'ai_agent') {
    return false
  }

  const metadata =
    message.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata)
      ? (message.metadata as Record<string, any>)
      : {}
  const turnStatus = String(message.turn?.status || metadata.turnStatus || '')
  const isTerminalFailure =
    turnStatus === CHAT_TURN_STATUS.INTERRUPTED || turnStatus === CHAT_TURN_STATUS.FAILED

  if (!isTerminalFailure) {
    return false
  }

  if (metadata.hiddenBecauseEmptyFailure) {
    return true
  }

  return !hasMeaningfulContent(message.content) && !hasVisibleAssistantMetadataArtifacts(metadata)
}

type HistoryMessage = {
  id: string
  senderId?: string | null
  content?: string | null
  files?: unknown
  metadata?: unknown
  turn?: { userMessageId?: string | null } | null
}

const metadataOf = (message: HistoryMessage) => (message.metadata || {}) as Record<string, any>

function calledChangingTool(message: HistoryMessage) {
  const { toolCalls, toolResults, toolResponse } = metadataOf(message)
  return [toolCalls, toolResults, toolResponse]
    .filter(Array.isArray)
    .flat()
    .some((call: any) => isMutatingChatTool(String(call?.toolName || call?.name || '')))
}

/**
 * A retry stores the question again, so the model would read it, and its images, once for every
 * attempt. Leaves out the attempts before the last one. An attempt that called a changing tool
 * stays, without the images, because the model has to know what is saved already.
 */
export function dropRetriedAttempts<T extends HistoryMessage>(messages: T[]): T[] {
  const questions = messages.filter(
    ({ senderId }) => senderId !== 'ai_agent' && senderId !== 'system_tool'
  )
  const retriedFrom = new Map<string, string | undefined>(
    questions.map((message) => [message.id, metadataOf(message).retriedFromMessageId])
  )
  const firstAttemptId = (id: string) => {
    const seen = new Set<string>()
    let current = id
    while (retriedFrom.get(current) && !seen.has(current)) {
      seen.add(current)
      current = retriedFrom.get(current)!
    }
    return current
  }

  const lastAttempts = new Map(questions.map(({ id }) => [firstAttemptId(id), id]))
  const superseded = new Set(
    questions.map(({ id }) => id).filter((id) => lastAttempts.get(firstAttemptId(id)) !== id)
  )
  if (superseded.size === 0) return messages

  const withChanges = new Set(
    messages.filter(calledChangingTool).map(({ turn }) => turn?.userMessageId)
  )
  return messages.flatMap((message) => {
    const questionId = superseded.has(message.id) ? message.id : message.turn?.userMessageId
    if (!questionId || !superseded.has(questionId)) return [message]
    if (!withChanges.has(questionId)) return []
    return [
      message.id === questionId && message.content?.trim() ? { ...message, files: null } : message
    ]
  })
}
