import { beforeEach, describe, expect, it, vi } from 'vitest'

const { checkQuota, saveUserMessage, createTurn, findLatestTurnForMessage } = vi.hoisted(() => ({
  checkQuota: vi.fn(),
  saveUserMessage: vi.fn(),
  createTurn: vi.fn(),
  findLatestTurnForMessage: vi.fn()
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { chatMessage: { findUnique: async () => null, updateMany: async () => ({}) } }
}))
vi.mock('../../../../../server/utils/services/chatService', () => ({
  chatService: { validateRoomAccess: vi.fn(), resolveReplyToId: vi.fn(), saveUserMessage }
}))
vi.mock('../../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    findLatestTurnForMessage,
    buildStableRequestMessages: async () => [],
    createTurn,
    enqueueTurn: vi.fn()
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
    createTurn.mockResolvedValue({ id: 'turn-2', status: 'RECEIVED' })
  })

  it('accepts the approval of a prepared action', async () => {
    await send(answer(true))
    expect(createTurn).toHaveBeenCalledTimes(1)
  })

  it('accepts a repeated send of a message that is already being answered', async () => {
    findLatestTurnForMessage.mockResolvedValue({ id: 'turn-1', status: 'RUNNING' })
    await send({ id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] })
    expect(createTurn).not.toHaveBeenCalled()
  })

  it.each([
    ['a new message', { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] }],
    ['a rejected action, which gets a new answer', answer(false)]
  ])('refuses %s', async (_name, message) => {
    await expect(send(message)).rejects.toMatchObject({ statusCode: 429 })
    expect(saveUserMessage).not.toHaveBeenCalled()
  })
})
