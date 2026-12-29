import { generateText } from 'ai'
import { createError, defineEventHandler, getRouterParam, readBody, type H3Event } from 'h3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { summarizeChatTask } from '../../trigger/summarize-chat'

vi.mock('ai', async (original) => ({ ...(await original<object>()), generateText: vi.fn() }))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  task: (definition: any) => definition
}))
vi.mock('#auth', () => ({ getServerSession: async () => ({ user: { id: 'room-changes' } }) }))
vi.stubGlobal('prisma', prisma)
vi.stubGlobal('defineEventHandler', defineEventHandler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', getRouterParam)
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('createError', createError)
const rename = (await import('../../server/api/chat/rooms/[id].patch')).default
const remove = (await import('../../server/api/chat/rooms/[id].delete')).default
const userId = 'room-changes'
const roomId = userId
beforeEach(async () => {
  await prisma.user.create({
    data: { id: userId, email: userId + '@example.test', aiMemoryEnabled: false }
  })
  await prisma.chatRoom.create({
    data: {
      id: roomId,
      name: 'New Chat',
      users: { create: { userId } },
      messages: {
        create: [
          { senderId: userId, content: 'How was my ride?' },
          { senderId: 'ai_agent', content: 'Steady.' }
        ]
      }
    }
  })
})
afterEach(async () => {
  await prisma.chatRoom.deleteMany({ where: { id: roomId } })
  await prisma.llmUsage.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
})

it.each(['PATCH', 'DELETE'])('respects a room %s while generating the title', async (method) => {
  const title = Promise.withResolvers<any>()
  vi.mocked(generateText).mockReset().mockReturnValueOnce(title.promise)
  const writing = (summarizeChatTask as any).run({ roomId, userId })
  await vi.waitFor(() => expect(generateText).toHaveBeenCalledTimes(1))
  const event = {
    method,
    context: { params: { id: roomId } },
    node: {
      req: {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'My title' })
      }
    }
  } as unknown as H3Event
  await expect(method === 'PATCH' ? rename(event) : remove(event)).resolves.toMatchObject({
    success: true
  })
  title.resolve({ text: 'Generated title', usage: {} })
  await writing
  const room = await prisma.chatRoom.findUniqueOrThrow({ where: { id: roomId } })
  expect(room.name).toBe(method === 'PATCH' ? 'My title' : 'New Chat')
  expect(Boolean(room.deletedAt)).toBe(method === 'DELETE')
  expect(room.metadata ?? {}).not.toHaveProperty('titleGeneratedAt')
})
