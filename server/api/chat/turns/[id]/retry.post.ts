import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { findActiveAttempt, lockAttempts } from '../../../../utils/chat/attempts'
import { findKeptChanges, keepChanges } from '../../../../utils/chat/kept-changes'
import { countOpenChatTurns } from '../../../../utils/chat/open-turns'
import { CHAT_TURN_STATUS } from '../../../../utils/chat/turns'
import { assertNoUncertainChatChange } from '../../../../utils/chat/uncertain-changes'
import { chatService } from '../../../../utils/services/chatService'
import { chatTurnService } from '../../../../utils/services/chatTurnService'
import { assertQuotaAllowed } from '../../../../utils/quotas/http'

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
    event,
    { reserved: await countOpenChatTurns(userId) }
  )

  const originalMessage = await prisma.chatMessage.findUnique({
    where: { id: turn.userMessageId }
  })

  if (!originalMessage) {
    throw createError({ statusCode: 404, message: 'Original user message not found.' })
  }

  const attempt = await prisma.$transaction(async (tx) => {
    await lockAttempts(tx, turn.lineageId)

    const activeAttempt = await findActiveAttempt(tx, turn.lineageId)
    if (activeAttempt) return { ...activeAttempt, created: false }

    // An adding tool can get other arguments this time, such as a new time, which hides the repeat.
    const originalMetadata = keepChanges(
      (originalMessage.metadata as any) || {},
      await findKeptChanges(tx, { lineageId: turn.lineageId }),
      []
    )

    const clonedMessage = await tx.chatMessage.create({
      data: {
        content: originalMessage.content,
        roomId: originalMessage.roomId,
        senderId: originalMessage.senderId,
        files: originalMessage.files as any,
        replyToId: originalMessage.replyToId,
        seen: { [userId]: new Date() },
        metadata: {
          sentAt: originalMessage.createdAt.toISOString(),
          ...originalMetadata,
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
          // The question may have been edited since
          ...(requestSnapshot.content && { content: originalMessage.content }),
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
