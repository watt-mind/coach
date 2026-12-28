import { afterEach, expect, it, vi } from 'vitest'

const userId = 'first-chat-visit-user'
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'first-chat-visit-user' })
}))

const { prisma } = await import('../../server/utils/db')
vi.stubGlobal('prisma', prisma)
const listRooms = (await import('../../server/api/chat/rooms.get')).default as any

afterEach(async () => {
  await prisma.chatRoom.deleteMany({ where: { users: { some: { userId } } } })
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('creates one default room for first visits made at once', async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })

  for (let round = 0; round < 5; round++) {
    const answers = await Promise.all([listRooms({}), listRooms({}), listRooms({})])

    const rooms = await prisma.chatRoom.findMany({ where: { users: { some: { userId } } } })
    expect(rooms).toHaveLength(1)
    for (const answer of answers) expect(answer).toMatchObject([{ roomId: rooms[0]!.id }])
    await prisma.chatRoom.deleteMany({ where: { id: rooms[0]!.id } })
  }
})

it('looks up only the newest message per room and keeps empty rooms', async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })
  const at = new Date('2026-07-01T10:00:00Z')
  for (const name of ['First', 'Second', 'Empty']) {
    await prisma.chatRoom.create({
      data: {
        name,
        users: { create: { userId } },
        messages: {
          create:
            name === 'Empty'
              ? []
              : [
                  { senderId: 'ai_agent', content: name, createdAt: at },
                  { senderId: userId, content: 'Older', createdAt: new Date(at.getTime() - 1000) }
                ]
        }
      }
    })
  }
  const rooms = await listRooms({})
  expect(rooms).toHaveLength(3)
  for (const room of rooms) {
    if (room.roomName === 'Empty') expect(room.lastMessage).toBeNull()
    else expect(room.lastMessage).toMatchObject({ content: room.roomName, senderId: 'ai_agent' })
  }
})
