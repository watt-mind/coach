import { requireAuth } from '../../utils/auth-guard'
import { signChatMessages } from '../../utils/chat-files'
import { expandStoredChatMessages } from '../../utils/chat/history'
import { attachTurnSkillSelections } from '../../utils/chat/turn-skill-selection'
import { prisma } from '../../utils/db'

defineRouteMeta({
  openAPI: {
    tags: ['Chat'],
    summary: 'List chat messages',
    description: 'Returns the message history for a specific chat room.',
    inputSchema: [
      {
        name: 'roomId',
        in: 'query',
        required: true,
        schema: { type: 'string' }
      },
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200 } },
      {
        name: 'before',
        in: 'query',
        description: 'Exclusive message ID in this room',
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  role: { type: 'string' },
                  parts: { type: 'array' },
                  metadata: { type: 'object' }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['chat:read'])
  const userId = user.id

  const { roomId, limit, before } = getQuery(event)
  const paged = limit !== undefined || before !== undefined
  if (
    (limit !== undefined &&
      (typeof limit !== 'string' || !/^[1-9]\d*$/.test(limit) || Number(limit) > 200)) ||
    (before !== undefined && (typeof before !== 'string' || !before.trim()))
  )
    throw createError({ statusCode: 400, message: 'Invalid message pagination' })

  if (typeof roomId !== 'string' || !roomId) {
    throw createError({ statusCode: 400, message: 'Room ID required' })
  }

  // Verify user is in the room and room is not deleted
  const participant = await prisma.chatParticipant.findUnique({
    where: {
      userId_roomId: {
        userId,
        roomId
      }
    },
    include: {
      room: {
        select: {
          deletedAt: true
        }
      }
    }
  })

  if (!participant || participant.room.deletedAt) {
    throw createError({ statusCode: 404, message: 'Room not found or access denied' })
  }

  const messages = await prisma.chatMessage.findMany({
    where: { roomId },
    orderBy: paged ? [{ createdAt: 'desc' }, { id: 'desc' }] : { createdAt: 'asc' },
    ...(limit !== undefined ? { take: Number(limit) } : {}),
    ...(before ? { cursor: { id: before, roomId }, skip: 1 } : {}),
    select: {
      id: true,
      content: true,
      senderId: true,
      turnId: true,
      createdAt: true,
      updatedAt: true,
      files: true,
      metadata: true,
      turn: {
        select: {
          id: true,
          status: true,
          failureReason: true,
          startedAt: true,
          finishedAt: true
        }
      }
    }
  })

  if (paged) messages.reverse()
  return signChatMessages(
    expandStoredChatMessages(await attachTurnSkillSelections(messages)),
    userId
  )
})
