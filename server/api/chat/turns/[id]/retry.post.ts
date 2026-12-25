import type { Prisma } from '@prisma/client'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { ACTIVE_CHAT_TURN_STATUSES, CHAT_TURN_STATUS } from '../../../../utils/chat/turns'
import { assertNoUncertainChatChange } from '../../../../utils/chat/uncertain-changes'
import { chatService } from '../../../../utils/services/chatService'
import { chatTurnService } from '../../../../utils/services/chatTurnService'
import { assertQuotaAllowed } from '../../../../utils/quotas/http'

/** The attempt that is already running for the message. Every retry shares its lineage. */
function findActiveAttempt(client: Prisma.TransactionClient, lineageId: string) {
  return client.chatTurn.findFirst({
    where: { lineageId, status: { in: ACTIVE_CHAT_TURN_STATUSES } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true }
  })
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['chat:write'])
  const userId = user.id
  const turnId = getRouterParam(event, 'id')

  if (!userId || !turnId) {
    throw createError({ statusCode: 400, message: 'Turn ID required.' })
  }

  const turn = await prisma.chatTurn.findUnique({
    where: { id: turnId }
  })

  if (!turn || turn.userId !== userId) {
    throw createError({ statusCode: 404, message: 'Turn not found.' })
  }

  await chatService.validateRoomAccess(userId, turn.roomId)

  // Before the checks below: a running attempt may be in the middle of saving a change.
  const runningAttempt = await findActiveAttempt(prisma, turn.lineageId)
  if (runningAttempt) {
    return { success: true, turnId: runningAttempt.id, status: runningAttempt.status }
  }

  // An earlier or later attempt counts too.
  await assertNoUncertainChatChange({ lineageId: turn.lineageId })

  await assertQuotaAllowed(
    userId,
    'chat',
    'Chat quota exceeded. Turn retry is unavailable until your limit resets.',
    event
  )

  const originalMessage = await prisma.chatMessage.findUnique({
    where: { id: turn.userMessageId }
  })

  if (!originalMessage) {
    throw createError({ statusCode: 404, message: 'Original user message not found.' })
  }

  const lockKey = `chat-retry:${turn.lineageId}`
  const attempt = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`

    const activeAttempt = await findActiveAttempt(tx, turn.lineageId)
    if (activeAttempt) return { ...activeAttempt, created: false }

    const clonedMessage = await tx.chatMessage.create({
      data: {
        content: originalMessage.content,
        roomId: originalMessage.roomId,
        senderId: originalMessage.senderId,
        files: originalMessage.files as any,
        replyToId: originalMessage.replyToId,
        seen: { [userId]: new Date() },
        metadata: {
          ...((originalMessage.metadata as any) || {}),
          retriedFromMessageId: originalMessage.id,
          turnStatus: CHAT_TURN_STATUS.QUEUED
        } as any
      }
    })

    await tx.chatRoom.update({
      where: { id: originalMessage.roomId },
      data: { lastMessageAt: new Date() }
    })

    const requestSnapshot = chatTurnService.getRequestSnapshot(turn)
    const rebuiltMessages = await chatTurnService.buildStableRequestMessages(
      turn.roomId,
      clonedMessage.id,
      25,
      tx
    )
    const retryTurn = await chatTurnService.createTurn(
      {
        roomId: turn.roomId,
        userId,
        userMessageId: clonedMessage.id,
        lineageId: turn.lineageId,
        retryOfTurnId: turn.id,
        request: {
          ...requestSnapshot,
          messages: rebuiltMessages,
          lastMessageId: clonedMessage.id
        }
      },
      tx
    )

    await tx.chatMessage.update({
      where: { id: clonedMessage.id },
      data: {
        turnId: retryTurn.id,
        metadata: {
          ...((clonedMessage.metadata as any) || {}),
          turnId: retryTurn.id,
          turnStatus: CHAT_TURN_STATUS.QUEUED
        } as any
      }
    })

    return { id: retryTurn.id, status: CHAT_TURN_STATUS.QUEUED, created: true }
  })

  if (attempt.created) await chatTurnService.enqueueTurn(attempt.id, userId)

  return {
    success: true,
    turnId: attempt.id,
    status: attempt.status
  }
})
