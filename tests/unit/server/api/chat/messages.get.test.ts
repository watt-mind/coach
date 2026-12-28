import { it, vi, expect } from 'vitest'
const findMany = vi.fn()
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { chatParticipant: { findUnique: async () => ({ room: {} }) }, chatMessage: { findMany } }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/chat-files', () => ({ signChatMessages: (x: any) => x }))
vi.mock('../../../../../server/utils/chat/history', () => ({
  expandStoredChatMessages: (x: any) => x
}))
vi.mock('../../../../../server/utils/chat/turn-skill-selection', () => ({
  attachTurnSkillSelections: (x: any) => x
}))
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', (e: any) => e.query)
vi.stubGlobal('createError', (e: any) => e)
it('chooses newest first with a stable exclusive cursor and preserves the legacy order', async () => {
  const handler = (await import('../../../../../server/api/chat/messages.get')).default
  const get = (query: object) => handler({ query: { roomId: 'room', ...query } } as any)
  findMany.mockResolvedValueOnce([{ id: 'b' }, { id: 'a' }]).mockResolvedValue([])
  expect(await get({ limit: '2', before: 'c' })).toEqual([{ id: 'a' }, { id: 'b' }])
  expect(findMany.mock.calls[0]![0]).toMatchObject({
    take: 2,
    skip: 1,
    cursor: { id: 'c', roomId: 'room' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  })
  await get({})
  expect(findMany.mock.calls[1]![0].orderBy).toEqual({ createdAt: 'asc' })
  expect(findMany.mock.calls[1]![0].take).toBeUndefined()
  await expect(get({ limit: '-1' })).rejects.toMatchObject({ statusCode: 400 })
})
