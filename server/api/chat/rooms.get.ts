import type { Prisma } from '@prisma/client'
import { requireAuth } from '../../utils/auth-guard'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'

defineRouteMeta({
  openAPI: {
    tags: ['Chat'],
    summary: 'List chat rooms',
    description: 'Returns the list of chat rooms for the authenticated user.',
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
                  roomId: { type: 'string' },
                  roomName: { type: 'string' },
                  avatar: { type: 'string' },
                  unreadCount: { type: 'integer' },
                  lastMessage: { type: 'object', nullable: true }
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

  // Find existing rooms for the user
  // Optimization: Sort in DB using lastMessageAt and use select for minimal data
  const roomFields = {
    id: true,
    name: true,
    avatar: true,
    createdAt: true,
    lastMessageAt: true
  } satisfies Prisma.ChatRoomSelect

  const findRooms = (db: Prisma.TransactionClient) =>
    db.chatRoom.findMany({
      where: {
        deletedAt: null,
        users: {
          some: {
            userId: userId
          }
        }
      },
      orderBy: {
        lastMessageAt: 'desc'
      },
      select: roomFields
    })

  let rooms = await findRooms(prisma)

  // If no room exists, create a default "AI Coach" room
  if (rooms.length === 0) {
    rooms = await prisma.$transaction(async (tx) => {
      // Two first visits at once take turns, so the second finds the room of the first.
      await lockUser(tx, userId)
      const existing = await findRooms(tx)
      if (existing.length > 0) return existing

      const aiRoom = await tx.chatRoom.create({
        data: {
          name: 'Coach Watts',
          avatar: '/media/logo.webp',
          lastMessageAt: new Date(),
          users: {
            create: [{ userId: userId }]
          }
        },
        select: roomFields
      })
      return [aiRoom]
    }, USER_LOCK_TRANSACTION)
  }

  // Prisma applies nested take per room after fetching the messages of every room.
  // Limit each lookup on the (roomId, createdAt) index before returning any content.
  const previews = await prisma.$queryRaw<{ roomId: string; content: string; senderId: string }[]>`
    SELECT latest.*
    FROM unnest(${rooms.map((room) => room.id)}::text[]) AS rooms(id)
    CROSS JOIN LATERAL (
      SELECT "roomId", "content", "senderId" FROM "ChatMessage"
      WHERE "roomId" = rooms.id
      ORDER BY "createdAt" DESC
      LIMIT 1
    ) AS latest
  `
  const previewByRoom = new Map(previews.map((message) => [message.roomId, message]))

  // Migration cutoff date: January 22, 2026
  const MIGRATION_CUTOFF = new Date('2026-01-22T00:00:00Z')
  const userImage = user.image || null

  // Common users list to avoid repeated object creation
  const commonUsers = [
    {
      _id: userId,
      username: 'Me',
      avatar: userImage,
      status: {
        state: 'online',
        lastChanged: 'today'
      }
    },
    {
      _id: 'ai_agent',
      username: 'Coach Watts',
      avatar: '/media/logo.webp',
      status: {
        state: 'online',
        lastChanged: 'always'
      }
    }
  ]

  // Format for vue-advanced-chat
  return rooms.map((room) => {
    const lastMessage = previewByRoom.get(room.id)
    const createdAtDate = new Date(room.createdAt)
    const isReadOnly = createdAtDate < MIGRATION_CUTOFF
    const activityDate = room.lastMessageAt ? new Date(room.lastMessageAt) : createdAtDate

    return {
      roomId: room.id,
      roomName: room.name,
      avatar: room.avatar,
      unreadCount: 0,
      isReadOnly,
      index: activityDate.getTime(),
      lastMessage: lastMessage
        ? {
            content: lastMessage.content,
            senderId: lastMessage.senderId,
            username: lastMessage.senderId === 'ai_agent' ? 'Coach Watts' : 'Me',
            saved: true,
            distributed: true,
            seen: true,
            new: false
          }
        : null,
      users: commonUsers,
      typingUsers: []
    }
  })
})
