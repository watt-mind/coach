import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  checkQuota,
  saveUserMessage,
  createTurnOnce,
  findLatestTurnForMessage,
  enqueueTurn,
  deleteMany
} = vi.hoisted(() => ({
  checkQuota: vi.fn(),
  saveUserMessage: vi.fn(),
  createTurnOnce: vi.fn(),
  findLatestTurnForMessage: vi.fn(),
  enqueueTurn: vi.fn(),
  deleteMany: vi.fn()
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    chatMessage: { findUnique: async () => null, updateMany: async () => ({}), deleteMany }
  }
}))
vi.mock('../../../../../server/utils/services/chatService', () => ({
  chatService: { validateRoomAccess: vi.fn(), resolveReplyToId: vi.fn(), saveUserMessage }
}))
vi.mock('../../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    findLatestTurnForMessage,
    buildStableRequestMessages: async () => [],
    createTurnOnce,
    enqueueTurn
  }
}))
vi.mock('../../../../../server/utils/chat/approval-continuation', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  findExistingApprovalResponseMessage: async () => null,
  resolveApprovalOriginLineageId: async () => 'turn-1',
  buildCanonicalApprovalResponse: async (response: any) => response
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const send = async (message: any) => {
  const { default: handler } = await import('../../../../../server/api/chat/messages.post')
  return (handler as any)({ context: {}, body: { roomId: 'room-1', messages: [message] } })
}
const answer = (approved: boolean) => ({
  id: 'tool-1',
  role: 'tool',
  parts: [{ type: 'tool-approval-response', toolCallId: 'call-1', approvalId: 'call-1', approved }]
})

describe('POST /api/chat/messages without any allowance left', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkQuota.mockRejectedValue(Object.assign(new Error('Quota exceeded'), { statusCode: 429 }))
    saveUserMessage.mockResolvedValue({ id: 'tool-1', metadata: {} })
    findLatestTurnForMessage.mockResolvedValue(null)
    createTurnOnce.mockResolvedValue({
      turn: { id: 'turn-2', status: 'RECEIVED' },
      created: true
    })
  })

  it('accepts the approval of a prepared action', async () => {
    await send(answer(true))
    expect(createTurnOnce).toHaveBeenCalledTimes(1)
  })

  it('accepts a repeated send of a message that is already being answered', async () => {
    findLatestTurnForMessage.mockResolvedValue({ id: 'turn-1', status: 'RUNNING' })
    await send({ id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] })
    expect(createTurnOnce).not.toHaveBeenCalled()
  })

  it.each([
    ['a new message', { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] }],
    ['a rejected action, which gets a new answer', answer(false)]
  ])('refuses %s, with the time the limit resets', async (_name, message) => {
    const data = { limit: 5, used: 5, resetsAt: '2026-12-27T00:00:00.000Z' }
    checkQuota.mockRejectedValue(
      Object.assign(new Error('Quota exceeded'), { statusCode: 429, data })
    )
    await expect(send(message)).rejects.toMatchObject({ statusCode: 429, data })
    expect(saveUserMessage).not.toHaveBeenCalled()
  })
})

describe('POST /api/chat/messages sent twice at once', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkQuota.mockResolvedValue(undefined)
    saveUserMessage.mockResolvedValue({ id: 'tool-1', metadata: {} })
    findLatestTurnForMessage.mockResolvedValue(null)
  })

  it('leaves a repeated approval to the turn that is already carrying it out', async () => {
    createTurnOnce.mockResolvedValue({
      turn: { id: 'turn-2', status: 'QUEUED', userMessageId: 'tool-0' },
      created: false
    })
    await send(answer(true))

    expect(createTurnOnce).toHaveBeenCalledWith(expect.objectContaining({ approvalId: 'call-1' }))
    expect(enqueueTurn).not.toHaveBeenCalled()
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'tool-1', turnId: null } })
  })

  it('keeps the message when a parallel request created its turn', async () => {
    createTurnOnce.mockResolvedValue({
      turn: { id: 'turn-2', status: 'QUEUED', userMessageId: 'tool-1' },
      created: false
    })
    await send(answer(true))

    expect(enqueueTurn).not.toHaveBeenCalled()
    expect(deleteMany).not.toHaveBeenCalled()
  })
})
