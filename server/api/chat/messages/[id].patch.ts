import { getRouterParam } from 'h3'
import { z } from 'zod'
import { deleteChatFiles, filesOfMessages } from '../../../utils/chat-files'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { checkQuota } from '../../../utils/quotas/engine'
import { countOpenChatTurns } from '../../../utils/chat/open-turns'
import { findKeptChanges, keepChanges } from '../../../utils/chat/kept-changes'
import { findKeptMessages } from '../../../utils/chat/edit-scope'
import { dropStaleSummary } from '../../../utils/chat/stale-summary'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { ACTIVE_CHAT_TURN_STATUSES } from '../../../utils/chat/turns'
import { chatTurnService } from '../../../utils/services/chatTurnService'
import { userMemoryService } from '../../../utils/services/userMemoryService'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = (session.user as any).id
  if (!userId) {
    throw createError({ statusCode: 401, message: 'User ID not found' })
  }

  const messageId = getRouterParam(event, 'id')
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
      createdAt: true,
      turn: { select: { lineageId: true } }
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
      await checkQuota(userId, 'chat', {
        reserved: await countOpenChatTurns(userId, { exceptRoomId: message.roomId })
      })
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

    const metadata = (message.metadata as Record<string, any> | null) || {}
    let nextMetadata: Record<string, any> = {
      ...metadata,
      editedAt: new Date().toISOString(),
      editCount: Number(metadata.editCount || 0) + 1
    }

    if (!metadata.originalContent) {
      nextMetadata.originalContent = message.content
    }

    const removedFiles = await prisma.$transaction(async (tx) => {
      const later = { roomId: message.roomId, createdAt: { gt: message.createdAt } }
      const laterMessages = await tx.chatMessage.findMany({
        where: later,
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          senderId: true,
          files: true,
          metadata: true,
          createdAt: true,
          turn: { select: { userMessageId: true } }
        }
      })
      const { keptIds, isKept } = findKeptMessages(message.id, laterMessages)
      const removed = laterMessages.filter(({ id }) => !keptIds.has(id))

      const laterTurns = await tx.chatTurn.findMany({
        where: later,
        select: { id: true, userMessageId: true }
      })
      const keptTurnIds = laterTurns
        .filter(({ userMessageId }) => isKept(userMessageId))
        .map(({ id }) => id)
      // By id too: a retry saves its question and its turn together, so both can have the same time.
      const discardedTurns = {
        roomId: message.roomId,
        OR: [{ createdAt: { gt: message.createdAt } }, { userMessageId: message.id }],
        ...(keptTurnIds.length > 0 ? { id: { notIn: keptTurnIds } } : {})
      }

      const activeDownstreamTurn = await tx.chatTurn.findFirst({
        where: {
          ...discardedTurns,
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

      // Before the room lock, as summarize-chat does.
      await userMemoryService.removeFactsOfMessages(
        tx,
        userId,
        [message.id],
        removed.map(({ id }) => id)
      )

      // Serialises with summarize-chat, which writes the summary under the same lock.
      await tx.$queryRaw`SELECT "id" FROM "ChatRoom" WHERE "id" = ${message.roomId} FOR UPDATE`

      // Read before the deletes below, so the summary cursor can still be located.
      const room = await tx.chatRoom.findUnique({
        where: { id: message.roomId },
        select: { metadata: true }
      })
      const staleSummaryMetadata = await dropStaleSummary(tx, room?.metadata, message)

      // Approvals that stay are later than the edited message, so its new history leaves them out.
      const keptApprovalTurnIds = laterTurns
        .filter(({ userMessageId }) => keptIds.has(userMessageId))
        .map(({ id }) => id)

      // What the discarded answers saved stays saved, so the new answer has to know about it. The
      // same goes for earlier attempts of a retried message: the new turn starts another lineage.
      nextMetadata = keepChanges(
        nextMetadata,
        await findKeptChanges(tx, {
          OR: [
            discardedTurns,
            ...(message.turn ? [{ lineageId: message.turn.lineageId }] : []),
            ...(keptApprovalTurnIds.length > 0 ? [{ id: { in: keptApprovalTurnIds } }] : [])
          ]
        }),
        removed
      )

      await tx.chatTurn.deleteMany({ where: discardedTurns })

      await tx.chatMessage.deleteMany({ where: { id: { in: removed.map(({ id }) => id) } } })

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

  const { updated, isSummaryStale } = await prisma.$transaction(async (tx) => {
    const isRewritten = content !== message.content
    if (isRewritten) await userMemoryService.removeFactsOfMessages(tx, userId, [message.id])

    await tx.$queryRaw`SELECT "id" FROM "ChatRoom" WHERE "id" = ${message.roomId} FOR UPDATE`
    const room = await tx.chatRoom.findUnique({
      where: { id: message.roomId },
      select: { metadata: true }
    })
    const summaryMetadata = isRewritten ? await dropStaleSummary(tx, room?.metadata, message) : null
    if (summaryMetadata) {
      await tx.chatRoom.update({
        where: { id: message.roomId },
        data: { metadata: summaryMetadata }
      })
    }

    return {
      isSummaryStale: summaryMetadata !== null,
      updated: await tx.chatMessage.update({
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
    }
  })

  // No new answer follows this edit, so nothing else would rebuild the summary now.
  if (isSummaryStale) {
    await dispatchTask('summarize-chat', { roomId: message.roomId, userId }).catch((error) =>
      console.error('Failed to schedule the chat summary after an edit', {
        roomId: message.roomId,
        error
      })
    )
  }

  return {
    success: true,
    message: updated
  }
})
