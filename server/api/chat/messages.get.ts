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

  const { roomId } = getQuery(event) as { roomId: string }

  if (!roomId) {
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
    orderBy: { createdAt: 'asc' },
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

  return signChatMessages(
    expandStoredChatMessages(await attachTurnSkillSelections(messages)),
    userId
  )
})
