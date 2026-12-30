import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])

const { db, createTurn, enqueueTurn, assertQuotaAllowed } = vi.hoisted(() => ({
  db: {
    chatTurn: { findUnique: vi.fn(), findFirst: vi.fn() },
    chatMessage: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    chatRoom: { update: vi.fn() },
    chatTurnToolExecution: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn()
  },
  createTurn: vi.fn(),
  enqueueTurn: vi.fn(),
  assertQuotaAllowed: vi.fn()
}))

vi.mock('../../../../../../server/utils/chat/open-turns', () => ({
  countOpenChatTurns: async () => 0
}))
vi.mock('../../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed }))
vi.mock('../../../../../../server/utils/services/chatService', () => ({
  chatService: { validateRoomAccess: vi.fn() }
}))
vi.mock('../../../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    getRequestSnapshot: (turn: any) => turn.metadata?.request ?? {},
    buildStableRequestMessages: vi.fn(async () => []),
    createTurn,
    enqueueTurn
  }
}))

const handler = (await import('../../../../../../server/api/chat/turns/[id]/retry.post'))
  .default as any
const SENT_AT = new Date('2026-12-28T22:50:00Z')
const event = { params: { id: 'turn-1' } }

let executions: { lineageId: string; toolName: string; status: string }[]

describe('POST /api/chat/turns/:id/retry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    executions = []
    db.chatTurn.findFirst.mockResolvedValue(null)
    db.$transaction.mockImplementation((run: any) => run(db))
    db.chatTurn.findUnique.mockResolvedValue({
      id: 'turn-1',
      userId: 'user-1',
      roomId: 'room-1',
      lineageId: 'lineage-1',
      userMessageId: 'message-1'
    })
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'message-1',
      roomId: 'room-1',
      createdAt: SENT_AT
    })
    db.chatMessage.create.mockResolvedValue({ id: 'message-2' })
    createTurn.mockResolvedValue({ id: 'turn-2' })
    db.chatTurnToolExecution.findMany.mockImplementation(async ({ where }: any) =>
      executions.filter((e) => e.lineageId === where.lineageId && e.status === where.status)
    )
  })

  it('does not run a change again when it may already be saved', async () => {
    executions = [{ lineageId: 'lineage-1', toolName: 'log_hydration_intake', status: 'STARTED' }]

    await expect(handler(event)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('may already be saved')
    })

    expect(assertQuotaAllowed).not.toHaveBeenCalled()
    expect(db.chatMessage.create).not.toHaveBeenCalled()
    expect(enqueueTurn).not.toHaveBeenCalled()
  })

  it.each([
    ['an unfinished read', 'lineage-1', 'get_recent_workouts', 'STARTED'],
    ['a finished change', 'lineage-1', 'log_hydration_intake', 'COMPLETED'],
    ['a failed change', 'lineage-1', 'log_hydration_intake', 'FAILED'],
    ['an unfinished change of another message', 'lineage-2', 'log_hydration_intake', 'STARTED']
  ])('retries after %s', async (_label, lineageId, toolName, status) => {
    executions = [{ lineageId, toolName, status }]

    await expect(handler(event)).resolves.toMatchObject({ success: true, turnId: 'turn-2' })
    expect(enqueueTurn).toHaveBeenCalledTimes(1)
  })

  it('retries with the question as it was edited', async () => {
    db.chatTurn.findUnique.mockResolvedValue({
      id: 'turn-1',
      userId: 'user-1',
      roomId: 'room-1',
      lineageId: 'lineage-1',
      userMessageId: 'message-1',
      metadata: { request: { content: 'I train on Tuesdays' } }
    })
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'message-1',
      roomId: 'room-1',
      content: 'I train on Thursdays',
      createdAt: SENT_AT
    })

    await handler(event)

    expect(createTurn.mock.calls[0]![0].request.content).toBe('I train on Thursdays')
  })

  it.each([
    [{}, SENT_AT.toISOString()],
    // The retry of a retry
    [{ sentAt: '2026-12-27T10:00:00.000Z' }, '2026-12-27T10:00:00.000Z']
  ])('keeps when the question with %j was sent', async (metadata, sentAt) => {
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'message-1',
      roomId: 'room-1',
      metadata,
      createdAt: SENT_AT
    })

    await handler(event)

    expect(db.chatMessage.create.mock.calls[0]![0].data.metadata).toMatchObject({ sentAt })
  })

  it('returns the attempt that is already running, also while it saves a change (CW-1342)', async () => {
    db.chatTurn.findFirst.mockResolvedValue({ id: 'turn-2', status: 'RUNNING' })
    executions = [{ lineageId: 'lineage-1', toolName: 'log_hydration_intake', status: 'STARTED' }]

    await expect(handler(event)).resolves.toEqual({
      success: true,
      turnId: 'turn-2',
      status: 'RUNNING'
    })
    expect(db.chatMessage.create).not.toHaveBeenCalled()
    expect(enqueueTurn).not.toHaveBeenCalled()
  })
})
