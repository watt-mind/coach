import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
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

  // Every retry of a message shares its lineage, so an earlier or later attempt counts too.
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

  const clonedMessage = await prisma.chatMessage.create({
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

  await prisma.chatRoom.update({
    where: { id: originalMessage.roomId },
    data: { lastMessageAt: new Date() }
  })

  const requestSnapshot = chatTurnService.getRequestSnapshot(turn)
  const rebuiltMessages = await chatTurnService.buildStableRequestMessages(
    turn.roomId,
    clonedMessage.id,
    25
  )
  const retryTurn = await chatTurnService.createTurn({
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
  })

  await prisma.chatMessage.update({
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

  await chatTurnService.enqueueTurn(retryTurn.id, userId)

  return {
    success: true,
    turnId: retryTurn.id,
    status: CHAT_TURN_STATUS.QUEUED
  }
})
