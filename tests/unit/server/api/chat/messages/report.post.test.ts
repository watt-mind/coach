import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async (event: any) => event.body)

const { findUnique, createIssue, validateRoomAccess, requireAuth } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  createIssue: vi.fn(),
  validateRoomAccess: vi.fn(),
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: { chatMessage: { findUnique } }
}))
vi.mock('../../../../../../server/utils/auth-guard', () => ({ requireAuth }))
vi.mock('../../../../../../server/utils/services/chatService', () => ({
  chatService: { validateRoomAccess }
}))
vi.mock('../../../../../../server/utils/repositories/issuesRepository', () => ({
  issuesRepository: { create: createIssue }
}))

const handler = (await import('../../../../../../server/api/chat/messages/[id]/report.post'))
  .default as any
const report = (reason?: string) => handler({ params: { id: 'message-1' }, body: { reason } })

describe('POST /api/chat/messages/:id/report', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    validateRoomAccess.mockResolvedValue(undefined)
    findUnique.mockResolvedValue({
      id: 'message-1',
      roomId: 'room-1',
      senderId: 'ai_agent',
      content: 'Train through the pain.',
      turnId: 'turn-1'
    })
  })

  it('files the answer as an issue of the athlete', async () => {
    await expect(report('unsafe_advice')).resolves.toEqual({ success: true })

    expect(requireAuth).toHaveBeenCalledWith(expect.anything(), ['chat:write'])
    expect(createIssue).toHaveBeenCalledWith('user-1', {
      title: 'Reported coach answer: Wrong or unsafe advice',
      description: 'Train through the pain.',
      chatRoomId: 'room-1',
      context: {
        source: 'ai_answer_report',
        reason: 'unsafe_advice',
        messageId: 'message-1',
        turnId: 'turn-1'
      }
    })
  })

  it('refuses a message from a room the athlete is not in', async () => {
    validateRoomAccess.mockRejectedValue(
      Object.assign(new Error('Access denied'), { statusCode: 404 })
    )
    await expect(report('offensive')).rejects.toMatchObject({ statusCode: 404 })
    expect(createIssue).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing message', () => findUnique.mockResolvedValue(null), 'offensive', 404],
    [
      'a message the athlete wrote',
      () => findUnique.mockResolvedValue({ id: 'm', roomId: 'room-1', senderId: 'user-1' }),
      'offensive',
      400
    ],
    ['an unknown reason', () => {}, 'boring', 400]
  ])('refuses %s', async (_label, arrange, reason, statusCode) => {
    arrange()
    await expect(report(reason)).rejects.toMatchObject({ statusCode })
    expect(createIssue).not.toHaveBeenCalled()
  })
})
