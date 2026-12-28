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
