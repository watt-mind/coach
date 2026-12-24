import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1', image: null })
}))
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)

const at = new Date('2026-07-01T10:00:00Z')
const room = { id: 'room-1', name: 'Room', avatar: null, createdAt: at, lastMessageAt: at }
vi.stubGlobal('prisma', {
  chatRoom: {
    findMany: vi
      .fn()
      .mockResolvedValue([
        { ...room, messages: [{ content: 'Hi', senderId: 'ai_agent', createdAt: at }] }
      ]),
    create: vi.fn().mockResolvedValue({ ...room, users: [], messages: [] })
  }
})

const list = (await import('../../../../../server/api/chat/rooms.get')).default
const create = (await import('../../../../../server/api/chat/rooms.post')).default

// The server knows neither the reader's time zone nor their language. Clients format
// the time from `index`; the mobile app shows `lastMessage.timestamp` as is if present.
describe('chat room times', () => {
  it('sends the activity time as a number, without a text formatted on the server', async () => {
    const [listed] = (await list({} as any)) as any[]
    const created = (await create({} as any)) as any

    for (const result of [listed, created]) {
      expect(result.index).toBe(at.getTime())
      expect(result.lastMessage.content).toBeTruthy()
      expect(result.lastMessage).not.toHaveProperty('timestamp')
    }
  })
})
