import { z } from 'zod'
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'
import { requireAuth } from '../../utils/auth-guard'
import { toStoredChatFiles } from '../../utils/chat-files'
import { prisma } from '../../utils/db'
import { checkQuota } from '../../utils/quotas/engine'
import { countOpenChatTurns } from '../../utils/chat/open-turns'
import { chatService } from '../../utils/services/chatService'
import { chatTurnService } from '../../utils/services/chatTurnService'
import {
  extractApprovalIdFromToolMessage,
  findExistingApprovalResponseMessage,
  isDeclinedResponse,
  findTurnForApprovalResponseMessage,
  isUnansweredApprovalResponse,
  resolveApprovalOriginLineageId,
  buildCanonicalApprovalResponse
} from '../../utils/chat/approval-continuation'
import {
  findApprovalAnswerProblem,
  sanitizeChatMessagesForToolApprovals
} from './sanitize-tool-approval'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['chat:write'])
  const session = event.context.session
  const userId = user.id

  const body = (await readBody(event)) ?? {}
  const { roomId, messages, files, replyMessage } = body
  const sentMessage = Array.isArray(messages) ? messages.at(-1) : null
  if (sentMessage?.role === 'tool') {
    const sentParts = [sentMessage.parts, sentMessage.content].find(Array.isArray) || []
    const problem = findApprovalAnswerProblem(sentParts)
    if (problem) throw createError({ statusCode: 400, message: problem })
  }
  const clientMessages = sanitizeChatMessagesForToolApprovals(
    Array.isArray(messages) ? messages : []
  )
  const truncatedMessages = clientMessages.slice(-25)

  const lastMessage = truncatedMessages?.[truncatedMessages.length - 1]
  const messageParts = Array.isArray(lastMessage?.parts)
    ? lastMessage.parts
    : typeof lastMessage?.content === 'string'
      ? [{ type: 'text', text: lastMessage.content }]
      : Array.isArray(lastMessage?.content)
        ? lastMessage.content
        : []

  const sentFiles = [
    ...messageParts
      .filter((part: any) => part?.type === 'file' && part?.url && part?.mediaType)
      .map((part: any) => ({
        url: part.url,
        mediaType: part.mediaType,
        filename: part.filename
      })),
    ...(Array.isArray(files) ? files : [])
  ].filter(
    (file: any, index: number, array: any[]) =>
      file?.url &&
      file?.mediaType &&
      index === array.findIndex((candidate) => candidate?.url === file.url)
  )
  const attachedFiles = toStoredChatFiles(sentFiles, userId)

  const content =
    typeof lastMessage?.content === 'string'
      ? lastMessage.content
      : messageParts
          .filter((p: any) => p?.type === 'text' && typeof p.text === 'string')
          .map((p: any) => p.text)
          .join('')

  const hasToolApprovalResponse = truncatedMessages.some((msg: any) => {
    if (msg.role !== 'tool') return false
    const parts = Array.isArray(msg.parts)
      ? msg.parts
      : Array.isArray(msg.content)
        ? msg.content
        : []
    return parts.some((part: any) => part?.type === 'tool-approval-response')
  })
  const isLastToolApprovalResponse =
    lastMessage?.role === 'tool' &&
    messageParts.some((part: any) => part?.type === 'tool-approval-response')

  // A repeated send of a message that is already being answered costs nothing.
  const existingLastMessageTurn =
    typeof lastMessage?.id === 'string'
      ? await chatTurnService.findLatestTurnForMessage(lastMessage.id)
      : null
  const isAccepted = Boolean(existingLastMessageTurn)
  // The request that prepared an action already used an allowance. The answer to it is always
  // stored, and the quota is checked again when the turn runs.
  if (!isLastToolApprovalResponse && !isAccepted) {
    try {
      await checkQuota(userId, 'chat', { reserved: await countOpenChatTurns(userId) })
    } catch (error: any) {
      if (error.statusCode === 429) {
        throw createError({
          statusCode: 429,
          message: error.message || 'Chat quota exceeded. Please wait or upgrade your plan.',
          data: error.data
        })
      }
      throw error
    }
  }

  const isAssistantApprovalContinuation =
    lastMessage?.role === 'assistant' &&
    Array.isArray(lastMessage?.parts) &&
    lastMessage.parts.some(
      (part: any) => part?.type?.startsWith('tool-') && part?.state === 'approval-responded'
    )

  const isReplayToolMessage = lastMessage?.role === 'tool' && !isLastToolApprovalResponse
  const isToolContinuationTurn =
    isLastToolApprovalResponse || hasToolApprovalResponse || isAssistantApprovalContinuation

  // The backend already executes tool steps within the active chat turn.
  // If the SDK replays a persisted tool-result message back to this endpoint,
  // creating a new turn here causes self-triggered continuation loops.
  if (isReplayToolMessage) {
    const stream = createUIMessageStream({
      execute: () => {}
    })

    return createUIMessageStreamResponse({ stream })
  }

  if (!roomId || (!content && attachedFiles.length === 0 && !isToolContinuationTurn)) {
    throw createError({ statusCode: 400, message: 'Room ID and content required' })
  }

  await chatService.validateRoomAccess(userId, roomId)
  const replyToId = await chatService.resolveReplyToId(roomId, replyMessage?._id)

  const incomingMessageId = lastMessage?.id
  const existingMessage = incomingMessageId
    ? await prisma.chatMessage.findUnique({
        where: { id: incomingMessageId },
        select: {
          id: true,
          roomId: true,
          senderId: true,
          metadata: true
        }
      })
    : null

  if (existingMessage) {
    const expectedSenderId = lastMessage?.role === 'tool' ? 'system_tool' : userId

    if (existingMessage.roomId !== roomId || existingMessage.senderId !== expectedSenderId) {
      throw createError({
        statusCode: 409,
        message: 'Incoming message ID does not match this room context.'
      })
    }
  }

  const shouldPersistIncomingMessage =
    !!lastMessage &&
    (lastMessage.role === 'user' || (lastMessage.role === 'tool' && isLastToolApprovalResponse))
  const approvalIdForContinuation = isLastToolApprovalResponse
    ? extractApprovalIdFromToolMessage(lastMessage)
    : null
  const buildApprovalResponse = (approvalId: string) => {
    const approvalPart = messageParts.find((part: any) => part?.type === 'tool-approval-response')
    return buildCanonicalApprovalResponse({
      roomId,
      approvalId,
      approved: approvalPart?.approved === true,
      reason: typeof approvalPart?.reason === 'string' ? approvalPart.reason : null
    })
  }
  let persistedMessage = existingMessage

  if (approvalIdForContinuation) {
    const existingApprovalResponse = await findExistingApprovalResponseMessage(
      roomId,
      approvalIdForContinuation
    )

    if (existingApprovalResponse) {
      const existingTurn = await findTurnForApprovalResponseMessage(existingApprovalResponse)
      const isAnswered =
        Boolean(existingTurn) ||
        !isUnansweredApprovalResponse(existingApprovalResponse, approvalIdForContinuation)
      // The same message sent again carries on below with the turn it already has.
      if (isAnswered && existingApprovalResponse.id !== incomingMessageId) {
        const stream = createUIMessageStream({
          execute: ({ writer }) => {
            if (existingTurn) {
              writer.write({
                type: 'data-chat-turn',
                data: {
                  turnId: existingTurn.id,
                  status: existingTurn.status
                },
                transient: true
              } as any)
            }
          }
        })

        return createUIMessageStreamResponse({ stream })
      }

      // Nothing was done with the saved answer yet, so this newer one takes its place, also
      // when it comes with the same message ID.
      // A saved denial is never replaced: it is carried out now.
      if (!isAnswered) {
        let metadata = (existingApprovalResponse.metadata as Record<string, any> | null) || {}
        if (!isDeclinedResponse(metadata, approvalIdForContinuation)) {
          const response = await buildApprovalResponse(approvalIdForContinuation)
          metadata = { ...metadata, toolResponse: [response] }
          await prisma.chatMessage.updateMany({
            where: {
              id: existingApprovalResponse.id,
              turnId: null,
              // A denial saved in the meantime stays.
              ...(response.approved
                ? { metadata: { path: ['toolResponse', '0', 'approved'], equals: true } }
                : {})
            },
            data: { metadata }
          })
        }
        persistedMessage = {
          id: existingApprovalResponse.id,
          roomId,
          senderId: 'system_tool',
          metadata
        }
      }
    }
  }

  if (shouldPersistIncomingMessage && !persistedMessage) {
    const metadata: any = {}
    if (lastMessage.role === 'tool') {
      if (!approvalIdForContinuation) {
        throw createError({
          statusCode: 400,
          message: 'Tool approval response is missing an approval identifier.'
        })
      }

      metadata.toolResponse = [await buildApprovalResponse(approvalIdForContinuation)]
    }

    persistedMessage = await chatService.saveUserMessage({
      userId,
      roomId,
      content: typeof content === 'string' ? content : '',
      role: lastMessage.role,
      metadata,
      id: incomingMessageId || undefined,
      replyToId,
      files: attachedFiles.length > 0 ? attachedFiles : undefined
    })
  }

  const triggerMessageId =
    persistedMessage?.id ||
    [...truncatedMessages]
      .reverse()
      .find((msg: any) => ['user', 'tool'].includes(msg?.role) && typeof msg?.id === 'string')?.id

  if (!triggerMessageId) {
    throw createError({ statusCode: 400, message: 'Could not identify the triggering message.' })
  }

  let turn =
    triggerMessageId === lastMessage?.id
      ? existingLastMessageTurn
      : await chatTurnService.findLatestTurnForMessage(triggerMessageId)

  if (!turn) {
    const approvalLineageId = isToolContinuationTurn
      ? await resolveApprovalOriginLineageId(roomId, truncatedMessages)
      : null

    const { turn: messageTurn, created } = await chatTurnService.createTurnOnce({
      roomId,
      userId,
      userMessageId: triggerMessageId,
      ...(approvalIdForContinuation ? { approvalId: approvalIdForContinuation } : {}),
      ...(approvalLineageId ? { lineageId: approvalLineageId } : {}),
      ...(persistedMessage
        ? { messageMetadata: (persistedMessage.metadata as Record<string, any> | null) || {} }
        : {}),
      request: {
        files: attachedFiles,
        replyMessage,
        lastMessageId: triggerMessageId,
        content: typeof content === 'string' ? content : '',
        coachingContext: {
          actorUserId: (session?.user as any)?.originalUserId || userId,
          isCoaching: !!(session?.user as any)?.isCoaching
        }
      }
    })

    turn = messageTurn

    if (created) {
      await chatTurnService.enqueueTurn(turn.id, userId)
    } else if (approvalIdForContinuation && turn.userMessageId !== triggerMessageId) {
      // The same approval was sent twice at once. Only the message that started the turn counts.
      await prisma.chatMessage.deleteMany({ where: { id: triggerMessageId, turnId: null } })
    }
  }

  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({
        type: 'data-chat-turn',
        data: {
          turnId: turn.id,
          status: turn.status
        },
        transient: true
      } as any)
    }
  })

  return createUIMessageStreamResponse({ stream })
})
