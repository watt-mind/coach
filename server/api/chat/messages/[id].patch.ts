import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { deleteChatFiles, filesOfMessages } from '../../../utils/chat-files'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { checkQuota } from '../../../utils/quotas/engine'
import { ACTIVE_CHAT_TURN_STATUSES } from '../../../utils/chat/turns'
import { chatTurnService } from '../../../utils/services/chatTurnService'

/**
 * Room metadata without the history summary, or null when the summary can stay: it
 * only stays if its cursor message still exists and is older than the edited one.
 */
async function dropStaleSummary(
  tx: Prisma.TransactionClient,
  roomMetadata: unknown,
  editedMessage: { id: string; createdAt: Date }
) {
  const {
    historySummary,
    lastSummarizedMessageId,
    summarizedCount,
    lastSummarizedAt,
    lastSummarizedTokenEstimate,
    ...rest
  } = (roomMetadata as Record<string, any> | null) || {}

  if (!historySummary && !lastSummarizedMessageId) return null

  if (lastSummarizedMessageId && lastSummarizedMessageId !== editedMessage.id) {
    const cursor = await tx.chatMessage.findUnique({
      where: { id: lastSummarizedMessageId },
      select: { createdAt: true }
    })
    if (cursor && cursor.createdAt < editedMessage.createdAt) return null
  }

  return rest as Prisma.InputJsonObject
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = (session.user as any).id
  if (!userId) {
    throw createError({ statusCode: 401, message: 'User ID not found' })
  }

  const messageId = event.context.params?.id
  if (!messageId) {
    throw createError({ statusCode: 400, message: 'Message ID required' })
  }

  const body = await readBody(event)
  const content = typeof body?.content === 'string' ? body.content.trim() : ''
  const roomId = typeof body?.roomId === 'string' ? body.roomId : undefined
  const regenerateFromEdit = body?.regenerateFromEdit === true

  if (!content) {
    throw createError({ statusCode: 400, message: 'Message content is required' })
  }

  if (content.length > 10000) {
    throw createError({ statusCode: 400, message: 'Message is too long' })
  }

  const message = await prisma.chatMessage.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      roomId: true,
      senderId: true,
      content: true,
      metadata: true,
      createdAt: true
    }
  })

  if (!message) {
    throw createError({ statusCode: 404, message: 'Message not found' })
  }

  if (roomId && message.roomId !== roomId) {
    throw createError({ statusCode: 400, message: 'Message does not belong to this room' })
  }

  if (message.senderId !== userId) {
    throw createError({ statusCode: 403, message: 'You can only edit your own messages' })
  }

  const participant = await prisma.chatParticipant.findUnique({
    where: {
      userId_roomId: {
        userId,
        roomId: message.roomId
      }
    },
    include: {
      room: {
        select: {
          id: true,
          deletedAt: true,
          createdAt: true
        }
      }
    }
  })

  if (!participant || participant.room.deletedAt) {
    throw createError({ statusCode: 404, message: 'Room not found or access denied' })
  }

  const MIGRATION_CUTOFF = new Date('2026-01-22T00:00:00Z')
  if (new Date(participant.room.createdAt) < MIGRATION_CUTOFF) {
    throw createError({
      statusCode: 403,
      message: 'This chat is read-only. Please start a new chat.'
    })
  }

  if (regenerateFromEdit) {
    // Before anything is deleted: without a new answer the later messages have to stay.
    try {
      await checkQuota(userId, 'chat')
    } catch (error: any) {
      if (error.statusCode === 429) {
        throw createError({
          statusCode: 429,
          message: error.message || 'Chat quota exceeded. Please wait or upgrade your plan.'
        })
      }
      throw error
    }

    const metadata = (message.metadata as Record<string, any> | null) || {}
    const nextMetadata: Record<string, any> = {
      ...metadata,
      editedAt: new Date().toISOString(),
      editCount: Number(metadata.editCount || 0) + 1
    }

    if (!metadata.originalContent) {
      nextMetadata.originalContent = message.content
    }

    const removedFiles = await prisma.$transaction(async (tx) => {
      const activeDownstreamTurn = await tx.chatTurn.findFirst({
        where: {
          roomId: message.roomId,
          createdAt: {
            gt: message.createdAt
          },
          status: {
            in: ACTIVE_CHAT_TURN_STATUSES
          }
        },
        select: {
          id: true
        }
      })

      if (activeDownstreamTurn) {
        throw createError({
          statusCode: 409,
          message: 'Cannot regenerate while a downstream response is still running.'
        })
      }

      // Serialises with summarize-chat, which writes the summary under the same lock.
      await tx.$queryRaw`SELECT "id" FROM "ChatRoom" WHERE "id" = ${message.roomId} FOR UPDATE`

      // Read before the deletes below, so the summary cursor can still be located.
      const room = await tx.chatRoom.findUnique({
        where: { id: message.roomId },
        select: { metadata: true }
      })
      const staleSummaryMetadata = await dropStaleSummary(tx, room?.metadata, message)

      await tx.chatTurn.deleteMany({
        where: {
          roomId: message.roomId,
          createdAt: {
            gt: message.createdAt
          }
        }
      })

      const downstream = {
        roomId: message.roomId,
        createdAt: {
          gt: message.createdAt
        }
      }
      const removed = await tx.chatMessage.findMany({
        where: downstream,
        select: { files: true }
      })
      await tx.chatMessage.deleteMany({ where: downstream })

      await tx.chatMessage.update({
        where: { id: message.id },
        data: {
          content,
          metadata: nextMetadata,
          turnId: null
        }
      })

      const latestRemainingMessage = await tx.chatMessage.findFirst({
        where: {
          roomId: message.roomId
        },
        orderBy: [{ createdAt: 'desc' }]
      })

      await tx.chatRoom.update({
        where: { id: message.roomId },
        data: {
          lastMessageAt: latestRemainingMessage?.createdAt || participant.room.createdAt,
          ...(staleSummaryMetadata ? { metadata: staleSummaryMetadata } : {})
        }
      })

      return filesOfMessages(removed)
    })

    await deleteChatFiles(removedFiles, userId).catch((error) =>
      console.error('Failed to delete the files of removed chat messages', {
        roomId: message.roomId,
        error
      })
    )

    const turn = await chatTurnService.createTurn({
      roomId: message.roomId,
      userId,
      userMessageId: message.id,
      request: {
        messages: await chatTurnService.buildStableRequestMessages(message.roomId, message.id, 25),
        lastMessageId: message.id,
        content,
        coachingContext: {
          actorUserId: (session.user as any)?.originalUserId || userId,
          isCoaching: !!(session.user as any)?.isCoaching
        }
      }
    })

    await prisma.chatMessage.update({
      where: { id: message.id },
      data: {
        turnId: turn.id,
        metadata: {
          ...nextMetadata,
          turnId: turn.id,
          turnStatus: turn.status
        } as any
      }
    })

    await chatTurnService.enqueueTurn(turn.id, userId)

    return {
      success: true,
      regenerateFromEdit: true,
      turnId: turn.id,
      messageId: message.id
    }
  }

  const metadata = (message.metadata as Record<string, any> | null) || {}
  const nextMetadata: Record<string, any> = {
    ...metadata,
    editedAt: new Date().toISOString(),
    editCount: Number(metadata.editCount || 0) + 1
  }

  if (!metadata.originalContent) {
    nextMetadata.originalContent = message.content
  }

  const updated = await prisma.chatMessage.update({
    where: { id: message.id },
    data: {
      content,
      metadata: nextMetadata
    },
    select: {
      id: true,
      content: true,
      metadata: true,
      updatedAt: true
    }
  })

  return {
    success: true,
    message: updated
  }
})
