import { afterAll, beforeEach, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { countOpenChatTurns } from '../../server/utils/chat/open-turns'

const id = 'open-turns'
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000)

async function clear() {
  await prisma.llmUsage.deleteMany({ where: { userId: id } })
  await prisma.chatRoom.deleteMany({ where: { id: { startsWith: id } } })
  await prisma.user.deleteMany({ where: { id } })
}
const turn = (room: string, status: string, createdAt: Date, more = {}) =>
  prisma.chatTurn.create({
    data: {
      id: `${id}-${room}`,
      roomId: `${id}-${room}`,
      userId: id,
      userMessageId: room,
      lineageId: room,
      status,
      createdAt,
      ...more
    }
  })

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id, email: 'open-turns@example.test' } })
  for (const room of ['a', 'b', 'c', 'd', 'e', 'f']) {
    await prisma.chatRoom.create({ data: { id: `${id}-${room}`, name: room } })
  }
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

it('counts the answers in other rooms that are still to come, and lets the first one go on', async () => {
  const sameMoment = at(1)
  const first = await turn('a', 'STREAMING', sameMoment)
  const second = await turn('b', 'QUEUED', sameMoment)
  await turn('c', 'COMPLETED', at(2))
  await turn('d', 'RUNNING', at(60))
  await turn('f', 'RUNNING', at(1), { metadata: { approvalId: 'call-1' } })
  const logged = await turn('e', 'STREAMING', at(3))
  await prisma.llmUsage.create({
    data: {
      userId: id,
      turnId: logged.id,
      operation: 'chat',
      provider: 'gemini',
      model: 'test',
      success: true
    } as any
  })

  expect(await countOpenChatTurns(id)).toBe(2)
  expect(await countOpenChatTurns(id, { before: first })).toBe(0)
  expect(await countOpenChatTurns(id, { before: second })).toBe(1)
  expect(await countOpenChatTurns(id, { exceptRoomId: first.roomId })).toBe(1)
})

it('counts an old answer again once it is resumed', async () => {
  await turn('a', 'QUEUED', at(90), { lastHeartbeatAt: new Date(), metadata: { request: {} } })
  expect(await countOpenChatTurns(id)).toBe(1)
})
