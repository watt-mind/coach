import { createError } from 'h3'
import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { getToolResultError } from './tool-execution'
import { CHAT_TOOL_EXECUTION_STATUS, CHAT_TURN_STATUS, isMutatingChatTool } from './turns'

const CANCELLED_DRAFT_MESSAGE =
  'This draft was cancelled by a later message. Ask for it again if you still need it.'

const REPLACED_DRAFT_MESSAGE = 'This draft was replaced by a newer one. Use the newer draft.'

function getMessageParts(message: any): any[] {
  if (Array.isArray(message?.parts)) return message.parts
  if (Array.isArray(message?.content)) return message.content
  return []
}

export function extractApprovalIdFromToolMessage(message: any): string | null {
  const approvalPart = getMessageParts(message).find(
    (part) => part?.type === 'tool-approval-response'
  )
  if (!approvalPart) return null
  return approvalPart.toolCallId || approvalPart.approvalId || null
}

function approvalResponseMatchesId(part: any, approvalId: string) {
  if (part?.type !== 'tool-approval-response') return false
  return part.toolCallId === approvalId || part.approvalId === approvalId
}

/** The result of an approved action replaces its approval. A refused action can be approved again. */
function answersApproval(part: any, approvalId: string) {
  if (approvalResponseMatchesId(part, approvalId)) return true
  return (
    part?.type === 'tool-result' &&
    part.toolCallId === approvalId &&
    !getToolResultError(part.result)
  )
}

export function isDeclinedResponse(metadata: unknown, approvalId: string) {
  const parts = (metadata as any)?.toolResponse
  return (
    Array.isArray(parts) &&
    parts.some(
      (part: any) => approvalResponseMatchesId(part, approvalId) && part.approved === false
    )
  )
}

/** The turn of the approval failed without a change that is saved or may be saved. */
async function failedWithoutChange(
  message: { turnId: string | null; turn?: { status: string } | null },
  db: Prisma.TransactionClient
) {
  if (!message.turnId || message.turn?.status !== CHAT_TURN_STATUS.FAILED) return false
  const executions = await db.chatTurnToolExecution.findMany({
    where: {
      turnId: message.turnId,
      status: { in: [CHAT_TOOL_EXECUTION_STATUS.STARTED, CHAT_TOOL_EXECUTION_STATUS.COMPLETED] }
    },
    select: { toolName: true }
  })
  return !executions.some(({ toolName }) => isMutatingChatTool(toolName))
}

/**
 * Whether a saved message settles the approval. A denial always does. An approved action can be
 * approved again when it was refused, or when its turn failed without a change.
 */
export async function settlesApproval(
  message: { turnId: string | null; metadata: unknown; turn?: { status: string } | null },
  approvalId: string,
  db: Prisma.TransactionClient = prisma
) {
  if (isDeclinedResponse(message.metadata, approvalId)) return true
  const parts = (message.metadata as any)?.toolResponse
  return (
    Array.isArray(parts) &&
    parts.some((part: any) => answersApproval(part, approvalId)) &&
    !(await failedWithoutChange(message, db))
  )
}

/** A denial that was saved and has no turn yet. */
export async function findUnstartedDenial(
  db: Prisma.TransactionClient,
  roomId: string,
  approvalId: string
) {
  const messages = await db.chatMessage.findMany({
    where: { roomId, senderId: 'system_tool', turnId: null },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { id: true, metadata: true }
  })
  return messages.find((message) => isDeclinedResponse(message.metadata, approvalId)) || null
}

export async function findExistingApprovalResponseMessage(roomId: string, approvalId: string) {
  const messages = await prisma.chatMessage.findMany({
    where: {
      roomId,
      senderId: 'system_tool'
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      turnId: true,
      metadata: true,
      turn: { select: { status: true } }
    }
  })

  for (const message of messages) {
    if (await settlesApproval(message, approvalId)) return message
  }

  return null
}

/**
 * Whether a saved answer to an approval was never carried out: the request that saved it ended
 * before it could create the turn.
 */
export function isUnansweredApprovalResponse(
  message: { turnId?: string | null; metadata?: unknown },
  approvalId: string
) {
  const parts = (message.metadata as any)?.toolResponse
  return (
    !message.turnId &&
    Array.isArray(parts) &&
    parts.some((part: any) => approvalResponseMatchesId(part, approvalId)) &&
    !parts.some((part: any) => part?.type === 'tool-result')
  )
}

export async function resolveApprovalOriginLineageId(
  roomId: string,
  messages: any[]
): Promise<string | null> {
  const latestMessage = messages[messages.length - 1]
  const approvalId = extractApprovalIdFromToolMessage(latestMessage)
  if (!approvalId) return null

  // Looked up in the database, because a client can send the approval without the history.
  const draft = await findPendingApprovalMessage(roomId, approvalId)
  if (draft?.turn?.lineageId) return draft.turn.lineageId

  const waitingTurn = await prisma.chatTurn.findFirst({
    where: {
      roomId,
      status: CHAT_TURN_STATUS.WAITING_FOR_TOOLS
    },
    orderBy: { createdAt: 'desc' },
    select: { lineageId: true }
  })

  return waitingTurn?.lineageId || null
}

export async function findTurnForApprovalResponseMessage(message: {
  id: string
  turnId?: string | null
}) {
  if (message.turnId) {
    return await prisma.chatTurn.findUnique({
      where: { id: message.turnId }
    })
  }

  return await prisma.chatTurn.findFirst({
    where: {
      userMessageId: message.id
    },
    orderBy: { createdAt: 'desc' }
  })
}

function findPendingApprovalInMetadata(metadata: Record<string, any>, approvalId: string) {
  const collections = ['pendingApprovals', 'toolApprovals']
  for (const key of collections) {
    const entries = Array.isArray(metadata[key]) ? metadata[key] : []
    const match = entries.find(
      (entry: any) => entry?.toolCallId === approvalId || entry?.approvalId === approvalId
    )
    if (match) return match
  }
  return null
}

/** The prepared action as it was stored, and the answer that asked for the approval. */
export async function findPendingApproval(roomId: string, approvalId: string) {
  const draft = await findPendingApprovalMessage(roomId, approvalId)
  if (!draft) return null
  const metadata = draft.metadata as Record<string, any>
  return {
    approval: findPendingApprovalInMetadata(metadata, approvalId),
    message: {
      id: draft.id,
      createdAt: draft.createdAt,
      approvals: Array.isArray(metadata.pendingApprovals) ? metadata.pendingApprovals : []
    }
  }
}

async function findPendingApprovalMessage(roomId: string, approvalId: string) {
  const assistantMessages = await prisma.chatMessage.findMany({
    where: {
      roomId,
      senderId: 'ai_agent'
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      createdAt: true,
      metadata: true,
      turn: { select: { finishedAt: true, lineageId: true } }
    }
  })

  return assistantMessages.find((message) => {
    const metadata = (message.metadata as Record<string, any> | null) || {}
    return !!findPendingApprovalInMetadata(metadata, approvalId)
  })
}

// A draft row is created when its turn starts, so a message sent while it was still being
// generated is not a reply to it. Approvals and tool results are stored as `system_tool`.
async function wasDraftCancelledByUserReply(
  roomId: string,
  draft: { createdAt: Date; turn?: { finishedAt: Date | null } | null },
  respondedAt?: Date
) {
  const reply = await prisma.chatMessage.findFirst({
    where: {
      roomId,
      senderId: { notIn: ['ai_agent', 'system_tool'] },
      createdAt: {
        gt: draft.turn?.finishedAt ?? draft.createdAt,
        ...(respondedAt ? { lt: respondedAt } : {})
      }
    },
    select: { id: true }
  })
  return !!reply
}

/**
 * Turns an approval into a denial when the user had already replied to the draft before
 * approving it. Reads the database because the request snapshot omits messages whose turn is
 * still active.
 */
export async function denyCancelledApproval(roomId: string, messages: any[]) {
  const latestMessage = messages[messages.length - 1]
  if (latestMessage?.role !== 'tool') return messages

  const parts = getMessageParts(latestMessage)
  const approvalId = extractApprovalIdFromToolMessage(latestMessage)
  if (!approvalId || !parts.some((part) => part?.approved)) return messages

  const draft = await findPendingApprovalMessage(roomId, approvalId)
  const respondedAt = latestMessage.createdAt ? new Date(latestMessage.createdAt) : undefined
  if (!draft || !(await wasDraftCancelledByUserReply(roomId, draft, respondedAt))) {
    return messages
  }

  return [
    ...messages.slice(0, -1),
    {
      ...latestMessage,
      parts: parts.map((part) =>
        approvalResponseMatchesId(part, approvalId)
          ? { ...part, approved: false, reason: CANCELLED_DRAFT_MESSAGE }
          : part
      )
    }
  ]
}

/**
 * Whether the answer to a refused approval prepared an action again. Approving the refused one as
 * well would make the change twice.
 */
async function wasDraftReplaced(roomId: string, approvalId: string) {
  const answers = await prisma.chatMessage.findMany({
    where: { roomId, senderId: 'system_tool' },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { turnId: true, metadata: true }
  })
  const turnIds = answers.flatMap(({ turnId, metadata }) => {
    const parts = (metadata as Record<string, any> | null)?.toolResponse
    const isRefused =
      Array.isArray(parts) &&
      parts.some(
        (part: any) =>
          part?.type === 'tool-result' &&
          part.toolCallId === approvalId &&
          getToolResultError(part.result)
      )
    return isRefused && turnId ? [turnId] : []
  })
  if (turnIds.length === 0) return false

  const replies = await prisma.chatMessage.findMany({
    where: { roomId, senderId: 'ai_agent', turnId: { in: turnIds } },
    select: { metadata: true }
  })
  return replies.some(({ metadata }) => {
    const pending = (metadata as Record<string, any> | null)?.pendingApprovals
    return Array.isArray(pending) && pending.length > 0
  })
}

export async function buildCanonicalApprovalResponse(input: {
  roomId: string
  approvalId: string
  approved: boolean
  reason?: string | null
}) {
  const draft = await findPendingApprovalMessage(input.roomId, input.approvalId)

  if (!draft) {
    throw createError({
      statusCode: 400,
      message: 'Approval request not found for this chat room.'
    })
  }

  if (input.approved && (await wasDraftCancelledByUserReply(input.roomId, draft))) {
    throw createError({
      statusCode: 409,
      message: CANCELLED_DRAFT_MESSAGE
    })
  }

  if (input.approved && (await wasDraftReplaced(input.roomId, input.approvalId))) {
    throw createError({
      statusCode: 409,
      message: REPLACED_DRAFT_MESSAGE
    })
  }

  const reason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim().slice(0, 500)
      : input.approved
        ? 'User confirmed action.'
        : 'User cancelled action.'

  return {
    type: 'tool-approval-response',
    toolCallId: input.approvalId,
    approvalId: input.approvalId,
    approved: input.approved,
    reason
  }
}
