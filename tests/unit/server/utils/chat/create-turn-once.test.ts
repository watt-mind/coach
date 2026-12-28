import { beforeEach, describe, expect, it, vi } from 'vitest'

const { tx } = vi.hoisted(() => ({
  tx: {
    $executeRaw: vi.fn(),
    chatTurn: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    chatMessage: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn()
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

  const answered = (approved: boolean, status = 'COMPLETED') => ({
    turnId: 'turn-1',
    turn: { status },
    metadata: {
      toolResponse: [{ type: 'tool-approval-response', toolCallId: 'call-1', approved }]
    }
  })

  it.each([
    ['declined it', answered(false)],
    ['declined it and then failed', answered(false, 'FAILED')],
    ['carried it out', answered(true)]
  ])('does not answer an approval again after a turn %s', async (_name, message) => {
    const turn = { id: 'turn-1', userMessageId: 'answer-a' }
    tx.chatTurn.findFirst.mockResolvedValue(turn)
    tx.chatMessage.findUnique.mockResolvedValue(message)

    await expect(create('approval-b', 'call-1')).resolves.toEqual({ turn, created: false })
    // A finished turn counts too
    expect(tx.chatTurn.findFirst.mock.calls[0]![0].where.OR[1]).not.toHaveProperty('status')
  })

  it('starts a new turn when the approved action failed without a change', async () => {
    tx.chatTurn.findFirst.mockResolvedValue({ id: 'turn-1', userMessageId: 'approval-a' })
    tx.chatMessage.findUnique.mockResolvedValue(answered(true, 'FAILED'))
    ;(tx as any).chatTurnToolExecution = { findMany: vi.fn(async () => []) }

    await expect(create('approval-b', 'call-1')).resolves.toMatchObject({ created: true })
  })

  it('carries out a saved denial instead of an approval that gets there first', async () => {
    tx.chatTurn.findFirst.mockResolvedValue(null)
    tx.chatMessage.findMany.mockResolvedValueOnce([
      { id: 'denial-a', metadata: answered(false).metadata }
    ])

    await chatTurnService.createTurnOnce({
      roomId: 'room-1',
      userId: 'user-1',
      userMessageId: 'approval-b',
      approvalId: 'call-1',
      messageMetadata: answered(true).metadata,
      request: {}
    })

    expect(tx.chatTurn.create.mock.calls[0]![0].data.userMessageId).toBe('denial-a')
    expect(tx.chatMessage.deleteMany).toHaveBeenCalledWith({
      where: { id: 'approval-b', roomId: 'room-1', turnId: null }
    })
    // The saved denial is not overwritten with the approval
    for (const [{ data }] of tx.chatMessage.updateMany.mock.calls) {
      expect(data.metadata.toolResponse?.[0]?.approved).not.toBe(true)
    }
  })

  it('does not write an approval over a denial saved since the lookup', async () => {
    tx.chatTurn.findFirst.mockResolvedValue(null)

    await chatTurnService.createTurnOnce({
      roomId: 'room-1',
      userId: 'user-1',
      userMessageId: 'approval-a',
      approvalId: 'call-1',
      messageMetadata: answered(true).metadata,
      request: {}
    })

    expect(tx.chatMessage.updateMany.mock.calls[0]![0].where).toEqual({
      id: 'approval-a',
      roomId: 'room-1',
      metadata: { path: ['toolResponse', '0', 'approved'], equals: true }
    })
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
