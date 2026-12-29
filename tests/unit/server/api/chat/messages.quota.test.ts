import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  checkQuota,
  saveUserMessage,
  createTurnOnce,
  findLatestTurnForMessage,
  enqueueTurn,
  deleteMany,
  updateMany,
  findExistingApproval
} = vi.hoisted(() => ({
  checkQuota: vi.fn(),
  saveUserMessage: vi.fn(),
  createTurnOnce: vi.fn(),
  findLatestTurnForMessage: vi.fn(),
  enqueueTurn: vi.fn(),
  deleteMany: vi.fn(),
  updateMany: vi.fn(async (_query: any) => ({ count: 1 })),
  findExistingApproval: vi.fn(async (): Promise<any> => null)
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    chatMessage: { findUnique: async () => null, updateMany, deleteMany },
    chatTurn: {
      count: async () => 2,
      findUnique: async ({ where }: any) => ({ ...where, status: 'COMPLETED' }),
      findFirst: async () => null
    }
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
  findExistingApprovalResponseMessage: findExistingApproval,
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

  it('stores the refusal of a prepared action', async () => {
    await send(answer(false))
    expect(saveUserMessage).toHaveBeenCalledTimes(1)
    expect(createTurnOnce).toHaveBeenCalledTimes(1)
  })

  it('refuses a new message, with the time the limit resets', async () => {
    const message = { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] }
    const data = { limit: 5, used: 5, resetsAt: '2026-12-27T00:00:00.000Z' }
    checkQuota.mockRejectedValue(
      Object.assign(new Error('Quota exceeded'), { statusCode: 429, data })
    )
    await expect(send(message)).rejects.toMatchObject({ statusCode: 429, data })
    // Two answers in other rooms are still to come.
    expect(checkQuota).toHaveBeenCalledWith(expect.anything(), 'chat', { reserved: 2 })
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

describe('POST /api/chat/messages for an approval that is already saved (CW-1437)', () => {
  const saved = (part: any, turnId: string | null = null) =>
    findExistingApproval.mockResolvedValueOnce({
      id: 'tool-0',
      turnId,
      metadata: { toolResponse: [{ toolCallId: 'call-1', ...part }] }
    })

  beforeEach(() => {
    vi.clearAllMocks()
    checkQuota.mockResolvedValue(undefined)
    findLatestTurnForMessage.mockResolvedValue(null)
    createTurnOnce.mockResolvedValue({
      turn: { id: 'turn-2', status: 'QUEUED', userMessageId: 'tool-0' },
      created: true
    })
  })

  it.each([true, false])(
    'carries out the latest answer (approved: %s) when the saved one never got a turn',
    async (approved) => {
      saved({ type: 'tool-approval-response', approved: true })
      await send(answer(approved))

      expect(updateMany.mock.calls[0]![0]).toMatchObject({
        where: { id: 'tool-0', turnId: null },
        data: { metadata: { toolResponse: [{ approvalId: 'call-1', approved }] } }
      })
      expect(saveUserMessage).not.toHaveBeenCalled()
      expect(createTurnOnce).toHaveBeenCalledWith(
        expect.objectContaining({ userMessageId: 'tool-0', approvalId: 'call-1' })
      )
      expect(enqueueTurn).toHaveBeenCalledWith('turn-2', 'user-1')
    }
  )

  it('keeps a saved denial that an approval follows', async () => {
    saved({ type: 'tool-approval-response', approved: false })
    await send(answer(true))

    expect(updateMany).not.toHaveBeenCalled()
    expect(saveUserMessage).not.toHaveBeenCalled()
    expect(createTurnOnce).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessageId: 'tool-0',
        messageMetadata: {
          toolResponse: [expect.objectContaining({ approved: false })]
        }
      })
    )
  })

  it('takes a changed answer that is sent again under the same message ID', async () => {
    findExistingApproval.mockResolvedValueOnce({
      id: 'tool-1',
      turnId: null,
      metadata: {
        toolResponse: [{ type: 'tool-approval-response', toolCallId: 'call-1', approved: true }]
      }
    })

    await send(answer(false))

    expect(updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: 'tool-1', turnId: null },
      data: { metadata: { toolResponse: [{ approvalId: 'call-1', approved: false }] } }
    })
    expect(createTurnOnce).toHaveBeenCalled()
  })

  it.each([
    ['has a turn', { type: 'tool-approval-response', approved: true }, 'turn-1'],
    ['has a result', { type: 'tool-result', result: { success: true } }, null]
  ])('does nothing again when the saved one %s', async (_name, part, turnId) => {
    saved(part, turnId)
    await send(answer(true))
    expect(createTurnOnce).not.toHaveBeenCalled()
  })
})

describe('POST /api/chat/messages with an approval that is not clear (CW-1543)', () => {
  const part = (approved: unknown, id = 'call-1') => ({
    type: 'tool-approval-response',
    toolCallId: id,
    approved
  })

  it.each([
    ['an unknown decision', [part('nem')]],
    ['two decisions', [part(true), part(false, 'call-2')]]
  ])('refuses %s before anything is stored', async (_label, parts) => {
    vi.clearAllMocks()

    await expect(send({ id: 'tool-1', role: 'tool', parts })).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('Nothing was changed')
    })

    expect(saveUserMessage).not.toHaveBeenCalled()
    expect(createTurnOnce).not.toHaveBeenCalled()
  })
})
