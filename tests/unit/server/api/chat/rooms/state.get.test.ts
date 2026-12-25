import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../../server/utils/db'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('getRouterParam', () => 'room-1')
  vi.stubGlobal('createError', (err: any) => {
    const error = new Error(err.message)
    ;(error as any).statusCode = err.statusCode
    return error
  })
})

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    chatParticipant: {
      findUnique: vi.fn()
    },
    chatMessage: {
      findFirst: vi.fn(),
      count: vi.fn()
    },
    chatTurn: {
      findFirst: vi.fn()
    },
    $transaction: vi.fn()
  }
}))

describe('GET /api/chat/rooms/[id]/state', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.chatParticipant.findUnique).mockResolvedValue({
      room: { deletedAt: null }
    } as any)
  })

  it('uses Promise.all with findFirst instead of $transaction and count', async () => {
    const now = new Date('2026-12-25T10:00:00.000Z')
    vi.mocked(prisma.chatMessage.findFirst)
      .mockResolvedValueOnce({
        id: 'msg-1',
        createdAt: now,
        updatedAt: now,
        senderId: 'user-1'
      } as any)
      .mockResolvedValueOnce({ id: 'msg-ai-1' } as any)
    vi.mocked(prisma.chatTurn.findFirst).mockResolvedValue({
      id: 'turn-1',
      status: 'RUNNING',
      updatedAt: now
    } as any)

    const handler = (await import('../../../../../../server/api/chat/rooms/[id]/state.get'))
      .default as any
    const result = await handler({})

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.chatMessage.count).not.toHaveBeenCalled()
    expect(prisma.chatMessage.findFirst).toHaveBeenCalledTimes(2)
    expect(result).toEqual({
      latestMessageId: 'msg-1',
      latestMessageCreatedAt: now.toISOString(),
      latestMessageUpdatedAt: now.toISOString(),
      latestMessageSenderId: 'user-1',
      activeTurnId: 'turn-1',
      activeTurnStatus: 'RUNNING',
      activeTurnUpdatedAt: now.toISOString(),
      hasAssistantMessage: true
    })
  })

  it('returns hasAssistantMessage false when no ai_agent message exists', async () => {
    vi.mocked(prisma.chatMessage.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    vi.mocked(prisma.chatTurn.findFirst).mockResolvedValue(null)

    const handler = (await import('../../../../../../server/api/chat/rooms/[id]/state.get'))
      .default as any
    const result = await handler({})

    expect(result.hasAssistantMessage).toBe(false)
    expect(result.latestMessageId).toBeNull()
    expect(result.activeTurnId).toBeNull()
  })
})
