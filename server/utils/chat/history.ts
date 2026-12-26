import { findServerMessage } from '../../../shared/server-messages'
import { convertToModelMessages } from 'ai'
import { toPrismaInputJsonValue } from '../prisma-json'
import { normalizeCoreMessagesForGemini } from './core-message-normalizer'

/**
 * Truncates message history to stay within a reasonable context window.
 * Ensures that tool calls and their results are kept together.
 */
export function truncateMessages(messages: any[], limit: number = 20): any[] {
  if (messages.length <= limit) return messages

  // 1. Keep the last message (the new user message)
  const lastMessage = messages[messages.length - 1]
  const history = messages.slice(0, -1)

  // 2. Take the last 'limit - 1' messages from history
  const truncatedHistory = history.slice(-(limit - 1))

  // 3. Gemini is strict about turn ordering. If truncation starts inside an
  // assistant/tool exchange, back up until the retained window starts on a user turn.
  while (truncatedHistory.length > 0 && truncatedHistory[0].role !== 'user') {
    const firstMsgIndexInOriginal = history.length - truncatedHistory.length
    if (firstMsgIndexInOriginal > 0) {
      truncatedHistory.unshift(history[firstMsgIndexInOriginal - 1])
    } else {
      break
    }
  }

  // 4. Ensure we don't end with an orphaned tool call that is missing its result
  // (Though the last message is usually the User message, so this is less likely)

  return [...truncatedHistory, lastMessage]
}

/**
 * Calculates a rough token count for messages to help with more precise truncation.
 * (Simplified estimation: 1 token ~= 4 characters for English)
 */
export function estimateTokenCount(messages: any[]): number {
  return messages.reduce((count, message) => {
    try {
      return count + Math.ceil(JSON.stringify(message).length / 4)
    } catch {
      return count + 1_000
    }
  }, 0)
}

const COMPACT_TOOL_PAYLOAD_THRESHOLD_CHARS = 1_500
const COMPACT_KEEP_RECENT_USER_TURNS = 2

function summarizeToolPayload(payload: unknown, toolName?: string): unknown {
  if (payload === null || payload === undefined || typeof payload !== 'object') {
    const str = String(payload ?? '')
    return str.length <= 300 ? payload : `${str.slice(0, 297)}...`
  }

  let serialized: string
  try {
    serialized = JSON.stringify(payload)
  } catch {
    return { _compacted: true, toolName }
  }
  if (serialized.length <= COMPACT_TOOL_PAYLOAD_THRESHOLD_CHARS) return payload

  if (Array.isArray(payload)) {
    return {
      _compacted: true,
      toolName,
      itemCount: payload.length,
      preview: serialized.slice(0, 240)
    }
  }

  const record = payload as Record<string, unknown>
  const kept: Record<string, unknown> = { _compacted: true }
  if (toolName) kept.toolName = toolName
  for (const key of [
    'success',
    'status',
    'id',
    'count',
    'total',
    'date',
    'title',
    'message',
    'error'
  ]) {
    const val = record[key]
    if (
      val !== undefined &&
      (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')
    ) {
      kept[key] = typeof val === 'string' && val.length > 200 ? `${val.slice(0, 197)}...` : val
    }
  }
  const arrayCounts: Record<string, number> = {}
  for (const [key, val] of Object.entries(record)) {
    if (Array.isArray(val)) arrayCounts[key] = val.length
  }
  if (Object.keys(arrayCounts).length > 0) kept.arrayCounts = arrayCounts
  return kept
}

/**
 * Compacts oversized historical tool-result payloads from earlier turns while keeping the most
 * recent user exchanges and all approval parts intact.
 */
export function compactOldToolResults(
  messages: any[],
  options: { keepRecentUserTurns?: number; maxPayloadChars?: number } = {}
): any[] {
  const keepRecentUserTurns = options.keepRecentUserTurns ?? COMPACT_KEEP_RECENT_USER_TURNS
  const maxPayloadChars = options.maxPayloadChars ?? COMPACT_TOOL_PAYLOAD_THRESHOLD_CHARS

  const userIndices: number[] = []
  messages.forEach((msg, idx) => {
    if (msg?.role === 'user') userIndices.push(idx)
  })
  if (userIndices.length <= keepRecentUserTurns) return messages

  const cutoffIndex = userIndices[userIndices.length - keepRecentUserTurns]!

  return messages.map((message, index) => {
    if (index >= cutoffIndex || !Array.isArray(message?.parts)) return message

    let changed = false
    const parts = message.parts.map((part: any) => {
      if (!part || typeof part !== 'object') return part
      if (
        part.type === 'tool-approval-request' ||
        part.type === 'tool-approval-response' ||
        part.state === 'approval-requested' ||
        part.state === 'approval-responded'
      ) {
        return part
      }

      if (part.type === 'tool-result' && part.result !== undefined) {
        let size: number
        try {
          size = JSON.stringify(part.result).length
        } catch {
          size = maxPayloadChars + 1
        }
        if (size > maxPayloadChars) {
          changed = true
          return {
            ...part,
            result: summarizeToolPayload(part.result, part.toolName)
          }
        }
      }

      if (
        typeof part.type === 'string' &&
        part.type.startsWith('tool-') &&
        part.state === 'output-available' &&
        part.output !== undefined
      ) {
        let size: number
        try {
          size = JSON.stringify(part.output).length
        } catch {
          size = maxPayloadChars + 1
        }
        if (size > maxPayloadChars) {
          changed = true
          return {
            ...part,
            output: summarizeToolPayload(part.output, part.type.slice('tool-'.length))
          }
        }
      }

      return part
    })

    return changed ? { ...message, parts } : message
  })
}

// The parts already hold these payloads, and the model is only sent the parts.
function withoutRepeatedPayloads(message: any) {
  if (!Array.isArray(message?.parts) || !message.metadata) return message
  const { toolCalls, toolResults, toolResponse, ...metadata } = message.metadata
  return { ...message, metadata }
}

/**
 * Bounds persisted model history by both turn count and serialized size. It drops
 * complete oldest turns, preserving the latest user request and never slicing a
 * tool payload into invalid JSON.
 */
export function boundMessagesForModel(
  messages: any[],
  options: { maxMessages?: number; maxEstimatedTokens?: number } = {}
) {
  const maxMessages = Math.max(2, options.maxMessages || 20)
  const maxEstimatedTokens = Math.max(1_000, options.maxEstimatedTokens || 30_000)
  let bounded = truncateMessages(messages.map(withoutRepeatedPayloads), maxMessages)
  // Before older messages are dropped completely
  if (estimateTokenCount(bounded) > maxEstimatedTokens) bounded = compactOldToolResults(bounded)

  while (bounded.length > 2 && estimateTokenCount(bounded) > maxEstimatedTokens) {
    const nextUserIndex = bounded.findIndex(
      (message, index) => index > 0 && message?.role === 'user'
    )
    if (nextUserIndex <= 0) break
    bounded = bounded.slice(nextUserIndex)
  }

  return bounded
}

function normalizeStoredToolCalls(metadata: any, messageId?: string) {
  const toolCallMap = new Map<string, any>()

  const register = (entry: any, fallbackId: string) => {
    const toolCallId = entry?.toolCallId || fallbackId
    if (!toolCallId) return

    const existing = toolCallMap.get(toolCallId) || {}
    const response =
      entry?.response !== undefined
        ? entry.response
        : entry?.result !== undefined
          ? entry.result
          : entry?.output !== undefined
            ? entry.output
            : existing.response

    toolCallMap.set(toolCallId, {
      toolCallId,
      name: entry?.name || entry?.toolName || existing.name,
      args: entry?.args ?? entry?.input ?? existing.args ?? {},
      response,
      rawToolCall: entry?.rawToolCall ?? existing.rawToolCall
    })
  }

  if (Array.isArray(metadata?.toolCalls)) {
    metadata.toolCalls.forEach((toolCall: any, index: number) => {
      register(toolCall, `call-${messageId || 'message'}-${index}`)
    })
  }

  if (Array.isArray(metadata?.toolResults)) {
    metadata.toolResults.forEach((toolResult: any, index: number) => {
      register(toolResult, `result-${messageId || 'message'}-${index}`)
    })
  }

  return Array.from(toolCallMap.values()).filter((toolCall) => toolCall.name)
}

export function expandStoredChatMessage(message: any) {
  const turnMetadataSource =
    message.turn?.metadata &&
    typeof message.turn.metadata === 'object' &&
    !Array.isArray(message.turn.metadata)
      ? (message.turn.metadata as Record<string, any>)
      : null
  const failureCode = findServerMessage(message.turn?.failureReason)?.code
  const turnMetadata = message.turn
    ? {
        turnId: message.turn.id,
        turnStatus: message.turn.status,
        turnFailureReason: message.turn.failureReason,
        // Lets API clients translate the reason.
        ...(failureCode ? { turnFailureCode: failureCode } : {}),
        turnStartedAt: message.turn.startedAt,
        turnFinishedAt: message.turn.finishedAt,
        ...(turnMetadataSource?.skillSelection
          ? { skillSelection: turnMetadataSource.skillSelection }
          : {})
      }
    : {}
  const metadata = {
    ...((message.metadata as any) || {}),
    ...turnMetadata
  }
  const role =
    message.senderId === 'ai_agent'
      ? 'assistant'
      : message.senderId === 'system_tool'
        ? 'tool'
        : 'user'

  if (role !== 'assistant') {
    const parts: any[] = []

    if (message.content) {
      parts.push({ type: 'text', text: message.content })
    }

    if (Array.isArray(message.files)) {
      message.files.forEach((file: any) => {
        if (!file?.url || !file?.mediaType) return
        parts.push({
          type: 'file',
          url: file.url,
          mediaType: file.mediaType,
          filename: file.filename
        })
      })
    }

    if (Array.isArray(metadata.toolResponse)) {
      metadata.toolResponse.forEach((part: any) => parts.push(part))
    }

    // Only for the model, which gets it as a note.
    delete metadata.keptChanges

    // The status was saved when the message was sent. Without its turn it would stay active forever.
    if (!message.turn) delete metadata.turnStatus

    return {
      id: message.id,
      role,
      parts: parts.length > 0 ? parts : undefined,
      content: message.content || '',
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
      metadata: {
        ...metadata,
        createdAt: message.createdAt,
        updatedAt: message.updatedAt,
        senderId: message.senderId
      }
    }
  }

  const parts: any[] = []
  const shouldHideEmptyFailure = !!metadata.hiddenBecauseEmptyFailure
  const shouldHideUntilContent = !!metadata.hideUntilContent

  // A tool call must be represented by exactly one part per assistant message. Legacy
  // messages persist the same call under both `toolApprovals` and `toolCalls`, and emitting
  // both produces two `functionCall` parts with the same id inside one Gemini `model`
  // content, which the API rejects with a bare 400 INVALID_ARGUMENT. The stored tool call
  // wins because it also carries the args, the raw call (thought signature) and the output.
  const storedToolCalls = normalizeStoredToolCalls(metadata, message.id)
  const storedToolCallIds = new Set<string>(
    storedToolCalls.map((toolCall: any) => toolCall.toolCallId).filter(Boolean)
  )
  const emittedToolCallIds = new Set<string>()

  if (Array.isArray(metadata.toolApprovals)) {
    metadata.toolApprovals.forEach((approval: any) => {
      if (approval?.toolCallId) {
        if (storedToolCallIds.has(approval.toolCallId)) return
        if (emittedToolCallIds.has(approval.toolCallId)) return
        emittedToolCallIds.add(approval.toolCallId)
      }

      parts.push({
        type: `tool-${approval.name}`,
        toolCallId: approval.toolCallId,
        state: 'approval-requested',
        input: approval.args || {},
        approval: {
          id: approval.approvalId || approval.toolCallId
        }
      })
    })
  }

  // Tool calls stored in pendingApprovals were blocked by needsApproval and never executed.
  // Reconstruct them as approval-requested parts so normalizeMessagesForSdk can match
  // the approval response by approvalId (via part.approval?.id) in continuation turns.
  const pendingApprovalIds = new Set<string>(
    Array.isArray(metadata.pendingApprovals)
      ? metadata.pendingApprovals.map((a: any) => a.toolCallId).filter(Boolean)
      : []
  )

  storedToolCalls.forEach((toolCall: any) => {
    if (toolCall.toolCallId) {
      if (emittedToolCallIds.has(toolCall.toolCallId)) return
      emittedToolCallIds.add(toolCall.toolCallId)
    }

    if (pendingApprovalIds.has(toolCall.toolCallId)) {
      parts.push({
        type: `tool-${toolCall.name}`,
        toolCallId: toolCall.toolCallId,
        state: 'approval-requested',
        input: toolCall.args || {},
        toolCall: toolCall.rawToolCall
          ? {
              ...toolCall.rawToolCall,
              toolCallId: toolCall.rawToolCall.toolCallId || toolCall.toolCallId,
              toolName: toolCall.rawToolCall.toolName || toolCall.name,
              input: toolCall.rawToolCall.input ?? toolCall.rawToolCall.args ?? toolCall.args ?? {},
              args: toolCall.rawToolCall.args ?? toolCall.rawToolCall.input ?? toolCall.args ?? {}
            }
          : undefined,
        approval: {
          id: toolCall.toolCallId
        }
      })
    } else {
      parts.push({
        type: `tool-${toolCall.name}`,
        toolCallId: toolCall.toolCallId,
        state: 'output-available',
        input: toolCall.args || {},
        toolCall: toolCall.rawToolCall
          ? {
              ...toolCall.rawToolCall,
              toolCallId: toolCall.rawToolCall.toolCallId || toolCall.toolCallId,
              toolName: toolCall.rawToolCall.toolName || toolCall.name,
              input: toolCall.rawToolCall.input ?? toolCall.rawToolCall.args ?? toolCall.args ?? {},
              args: toolCall.rawToolCall.args ?? toolCall.rawToolCall.input ?? toolCall.args ?? {}
            }
          : undefined,
        output: toolCall.response
      })
    }
  })

  if (message.content && message.content.trim()) {
    parts.push({ type: 'text', text: message.content })
  } else if (metadata.turnStatus === 'INTERRUPTED' && !shouldHideEmptyFailure) {
    parts.push({ type: 'text', text: 'Response interrupted before completion.' })
  }

  if (parts.length === 0 && !shouldHideEmptyFailure && !shouldHideUntilContent) {
    parts.push({ type: 'text', text: ' ' })
  }

  return {
    id: message.id,
    role: 'assistant',
    parts,
    content: message.content || ' ',
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    metadata: {
      ...metadata,
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
      senderId: message.senderId
    }
  }
}

export function expandStoredChatMessages(messages: any[]) {
  return messages.map((message) => expandStoredChatMessage(message))
}

export async function buildModelMessagesFromStoredChatMessages(messages: any[], tools: any) {
  const historyMessages = expandStoredChatMessages(messages)
  const coreMessages = await convertToModelMessages(historyMessages as any, { tools: tools as any })
  return normalizeCoreMessagesForGemini(coreMessages)
}

export function buildPersistedToolCalls(toolCalls: any[] = [], toolResults: any[] = []) {
  const toolCallMap = new Map<string, any>()

  const register = (entry: any) => {
    if (!entry?.toolCallId) return

    const existing = toolCallMap.get(entry.toolCallId) || {}
    toolCallMap.set(entry.toolCallId, {
      toolCallId: entry.toolCallId,
      name: entry.name || entry.toolName || existing.name,
      args: entry.args ?? entry.input ?? existing.args ?? {},
      rawToolCall:
        entry.type === 'tool-call'
          ? {
              ...existing.rawToolCall,
              ...entry
            }
          : existing.rawToolCall,
      response:
        entry.response !== undefined
          ? entry.response
          : entry.result !== undefined
            ? entry.result
            : entry.output !== undefined
              ? entry.output
              : existing.response,
      timestamp: existing.timestamp || entry.timestamp || new Date().toISOString()
    })
  }

  toolCalls.forEach((toolCall: any) => register(toolCall))
  toolResults.forEach((toolResult: any) => register(toolResult))

  // AI SDK tool events can contain runtime-only values (for example Zod's
  // `addIssue` function) inside raw provider metadata. Prisma JSON columns and
  // websocket payloads must only receive plain JSON values.
  return toPrismaInputJsonValue(
    Array.from(toolCallMap.values()).filter((toolCall) => toolCall.name)
  ) as any[]
}
