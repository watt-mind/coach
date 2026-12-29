import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { findActiveAttempt, lockAttempts } from '../../../../utils/chat/attempts'
import { findKeptChanges, keepChanges } from '../../../../utils/chat/kept-changes'
import { dropStaleSummary } from '../../../../utils/chat/stale-summary'
import { CHAT_TURN_STATUS } from '../../../../utils/chat/turns'
import { assertNoUncertainChatChange } from '../../../../utils/chat/uncertain-changes'
import { getJsonObject } from '../../../../utils/prisma-json'
import { chatService } from '../../../../utils/services/chatService'
import { chatTurnService } from '../../../../utils/services/chatTurnService'

/** Reading the history of a long chat can take longer than the default of five seconds. */
const RESUME_TRANSACTION = { maxWait: 10_000, timeout: 20_000 }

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

  if (turn.status !== CHAT_TURN_STATUS.INTERRUPTED) {
    throw createError({ statusCode: 400, message: 'Only interrupted turns can be resumed.' })
  }

  await assertNoUncertainChatChange({ turnId: turn.id })

  const requestSnapshot = chatTurnService.getRequestSnapshot(turn)

  const otherAttempt = await prisma.$transaction(async (tx) => {
    await lockAttempts(tx, turn.lineageId)
    const activeAttempt = await findActiveAttempt(tx, turn.lineageId, turn.id)
    if (activeAttempt) return activeAttempt

    // Serialises with summarize-chat, which writes the summary under the same lock.
    await tx.$queryRaw`SELECT "id" FROM "ChatRoom" WHERE "id" = ${turn.roomId} FOR UPDATE`

    // The history ends at the question, so the question has to name what this answer, or an earlier
    // attempt, already saved.
    const changes = await findKeptChanges(tx, { lineageId: turn.lineageId })
    const question = await tx.chatMessage.findUnique({
      where: { id: turn.userMessageId },
      select: { content: true, metadata: true }
    })
    if (changes.length > 0 && question) {
      const metadata = getJsonObject(question.metadata) || {}
      await tx.chatMessage.update({
        where: { id: turn.userMessageId },
        data: { metadata: keepChanges(metadata, changes, []) }
      })
    }
    const rebuiltMessages = await chatTurnService.buildStableRequestMessages(
      turn.roomId,
      turn.userMessageId,
      25,
      tx
    )

    const resumed = await tx.chatTurn.updateMany({
      where: { id: turn.id, status: CHAT_TURN_STATUS.INTERRUPTED },
      data: {
        status: CHAT_TURN_STATUS.QUEUED,
        lastHeartbeatAt: new Date(),
        finishedAt: null,
        failureReason: null,
        metadata: {
          request: {
            ...requestSnapshot,
            // The question may have been edited since
            ...(requestSnapshot.content && question?.content && { content: question.content }),
            messages: rebuiltMessages,
            lastMessageId: requestSnapshot.lastMessageId || turn.userMessageId
          }
        } as any
      }
    })
    if (resumed.count === 0) {
      throw createError({ statusCode: 400, message: 'Only interrupted turns can be resumed.' })
    }

    if (turn.assistantMessageId) {
      const assistantMessage = await tx.chatMessage.findUnique({
        where: { id: turn.assistantMessageId }
      })
      if (assistantMessage) {
        const room = await tx.chatRoom.findUnique({
          where: { id: turn.roomId },
          select: { metadata: true }
        })
        // The new answer keeps the date of the old one, so an incremental summary would skip it.
        const metadata = await dropStaleSummary(tx, room?.metadata, assistantMessage)
        if (metadata) {
          await tx.chatRoom.update({ where: { id: turn.roomId }, data: { metadata } })
        }

        await tx.chatMessage.update({
          where: { id: assistantMessage.id },
          data: {
            content: ' ',
            metadata: {
              ...((assistantMessage.metadata as any) || {}),
              isDraft: true,
              turnStatus: CHAT_TURN_STATUS.QUEUED,
              interrupted: false,
              failureReason: null
            } as any
          }
        })
      }
    }
    return null
  }, RESUME_TRANSACTION)
  if (otherAttempt) {
    return { success: true, turnId: otherAttempt.id, status: otherAttempt.status }
  }

  await chatTurnService.enqueueTurn(turn.id, userId)

  return {
    success: true,
    turnId: turn.id,
    status: CHAT_TURN_STATUS.QUEUED
  }
})
