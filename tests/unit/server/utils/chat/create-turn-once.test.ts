import { beforeEach, describe, expect, it, vi } from 'vitest'

const { tx } = vi.hoisted(() => ({
  tx: {
    $executeRaw: vi.fn(),
    chatTurn: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    chatMessage: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn()
    },
    $queryRaw: async () => []
  }
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { $transaction: async (run: any) => run(tx) }
}))

const { chatTurnService } = await import('../../../../../server/utils/services/chatTurnService')

const create = (userMessageId: string, approvalId?: string) =>
  chatTurnService.createTurnOnce({
    roomId: 'room-1',
    userId: 'user-1',
    userMessageId,
    approvalId,
    request: {}
  })
const storedResponse = (part: any) =>
  tx.chatMessage.findUnique.mockResolvedValue({ metadata: { toolResponse: [part] } })

describe('createTurnOnce', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    tx.chatTurn.create.mockResolvedValue({ id: 'new-turn', status: 'QUEUED' })
    tx.chatMessage.findMany.mockResolvedValue([])
  })

  it('creates a turn under the lock of its message', async () => {
    tx.chatTurn.findFirst.mockResolvedValue(null)

    await expect(create('message-1')).resolves.toMatchObject({
      turn: { id: 'new-turn', lineageId: 'new-turn' },
      created: true
    })
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.chatTurn.findFirst.mock.invocationCallOrder[0]!
    )
  })

  it('returns the turn that the message already has', async () => {
    const turn = { id: 'turn-1', userMessageId: 'message-1' }
    tx.chatTurn.findFirst.mockResolvedValue(turn)

    await expect(create('message-1')).resolves.toEqual({ turn, created: false })
  })

  it('shares the turn that is still carrying out the approval', async () => {
    const turn = { id: 'turn-1', userMessageId: 'approval-a' }
    tx.chatTurn.findFirst.mockResolvedValue(turn)
    storedResponse({ type: 'tool-approval-response', toolCallId: 'call-1' })

    await expect(create('approval-b', 'call-1')).resolves.toEqual({ turn, created: false })
  })

  it('starts a new turn when the action was refused and the answer is still being written', async () => {
    tx.chatTurn.findFirst.mockResolvedValue({ id: 'turn-1', userMessageId: 'approval-a' })
    storedResponse({ type: 'tool-result', toolCallId: 'call-1', result: { error: 'Taken' } })

    await expect(create('approval-b', 'call-1')).resolves.toMatchObject({ created: true })
  })

  it('carries out the answer it saves when another tab replaced it just before', async () => {
    const answer = (approved: boolean) => ({
      toolResponse: [{ type: 'tool-approval-response', toolCallId: 'call-1', approved }]
    })
    const row: any = {
      id: 'approval-a',
      roomId: 'room-1',
      senderId: 'system_tool',
      content: '',
      createdAt: new Date(),
      metadata: answer(true)
    }
    tx.chatTurn.findFirst.mockResolvedValue(null)
    tx.chatMessage.findMany.mockImplementation(async () => [{ ...row }])
    tx.chatMessage.findFirst.mockImplementation(async () => ({ ...row }))
    tx.chatMessage.updateMany.mockImplementation(async ({ data }) => Object.assign(row, data))

    await chatTurnService.createTurnOnce({
      roomId: 'room-1',
      userId: 'user-1',
      userMessageId: 'approval-a',
      approvalId: 'call-1',
      messageMetadata: answer(false),
      request: {}
    })

    const { request } = tx.chatTurn.create.mock.calls[0]![0].data.metadata
    expect(request.messages[0].parts[0]).toMatchObject({ approved: false })
    expect(row).toMatchObject({
      turnId: 'new-turn',
      metadata: { ...answer(false), turnId: 'new-turn', turnStatus: 'QUEUED' }
    })
  })
})
