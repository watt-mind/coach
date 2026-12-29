import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])

const { db, requireAuth, validateRoomAccess, buildMessages, enqueueTurn } = vi.hoisted(() => ({
  db: {
    chatTurn: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    chatMessage: { findUnique: vi.fn(), update: vi.fn() },
    chatRoom: { findUnique: vi.fn(), update: vi.fn() },
    chatTurnToolExecution: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    $transaction: vi.fn()
  },
  requireAuth: vi.fn(),
  validateRoomAccess: vi.fn(),
  buildMessages: vi.fn(),
  enqueueTurn: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../../server/utils/auth-guard', () => ({ requireAuth }))
vi.mock('../../../../../../server/utils/services/chatService', () => ({
  chatService: { validateRoomAccess }
}))
vi.mock('../../../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    getRequestSnapshot: (turn: any) => turn.metadata.request,
    buildStableRequestMessages: buildMessages,
    enqueueTurn
  }
}))

const handler = (await import('../../../../../../server/api/chat/turns/[id]/resume.post'))
  .default as any
const event = { params: { id: 'turn-1' } }

let turn: any
let executions: { toolName: string; status: string }[]

function expectUntouched() {
  expect(db.chatMessage.update).not.toHaveBeenCalled()
  expect(enqueueTurn).not.toHaveBeenCalled()
  expect(turn.status).not.toBe('QUEUED')
}

describe('POST /api/chat/turns/:id/resume', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    turn = {
      id: 'turn-1',
      userId: 'user-1',
      roomId: 'room-1',
      userMessageId: 'message-1',
      assistantMessageId: 'draft-1',
      lineageId: 'lineage-1',
      status: 'INTERRUPTED',
      metadata: { request: { messages: [], content: 'Log 500 ml' } }
    }
    executions = []
    requireAuth.mockResolvedValue({ id: 'user-1' })
    validateRoomAccess.mockResolvedValue(undefined)
    buildMessages.mockResolvedValue([{ id: 'message-1' }])
    enqueueTurn.mockResolvedValue({})
    db.$transaction.mockImplementation((run: any) => run(db))
    db.chatTurn.findUnique.mockImplementation(async () => ({ ...turn }))
    db.chatTurn.findFirst.mockResolvedValue(null)
    db.chatTurn.updateMany.mockImplementation(async ({ where, data }: any) => {
      if (turn.status !== where.status) return { count: 0 }
      Object.assign(turn, data)
      return { count: 1 }
    })
    db.chatMessage.findUnique.mockResolvedValue({ id: 'draft-1', metadata: { kept: true } })
    db.chatTurnToolExecution.findMany.mockImplementation(async ({ where }: any) =>
      executions.filter(({ status }) => status === where.status)
    )
  })

  it('does not run a change again when it may already be saved', async () => {
    let waterMl = 500
    executions = [{ toolName: 'log_hydration_intake', status: 'STARTED' }]
    enqueueTurn.mockImplementation(async () => {
      waterMl += 500
    })

    await expect(handler(event)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('may already be saved')
    })

    expect(waterMl).toBe(500)
    expectUntouched()
    expect(db.chatTurn.updateMany).not.toHaveBeenCalled()
    expect(buildMessages).not.toHaveBeenCalled()
  })

  it.each([
    ['no tools', []],
    ['an unfinished read', [{ toolName: 'get_recent_workouts', status: 'STARTED' }]],
    ['a finished change', [{ toolName: 'log_hydration_intake', status: 'COMPLETED' }]]
  ])('resumes a turn with %s', async (_label, toolExecutions) => {
    executions = toolExecutions

    await expect(handler(event)).resolves.toMatchObject({ success: true, status: 'QUEUED' })

    expect(turn).toMatchObject({
      status: 'QUEUED',
      failureReason: null,
      metadata: {
        request: {
          content: 'Log 500 ml',
          messages: [{ id: 'message-1' }],
          lastMessageId: 'message-1'
        }
      }
    })
    expect(db.chatMessage.update.mock.calls[0]![0].data).toMatchObject({
      content: ' ',
      metadata: { kept: true, isDraft: true, turnStatus: 'QUEUED' }
    })
    expect(enqueueTurn).toHaveBeenCalledTimes(1)
  })

  it('resumes with the question as it was edited', async () => {
    db.chatMessage.findUnique.mockResolvedValue({ content: 'Log 300 ml', metadata: {} })

    await handler(event)

    expect(turn.metadata.request.content).toBe('Log 300 ml')
  })

  it('resumes only once when two requests overlap', async () => {
    const results = await Promise.allSettled([handler(event), handler(event)])

    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(enqueueTurn).toHaveBeenCalledTimes(1)
    expect(db.chatMessage.update).toHaveBeenCalledTimes(1)
  })

  it('keeps the sign-in, ownership, room and status checks', async () => {
    requireAuth.mockRejectedValueOnce(Object.assign(new Error('no'), { statusCode: 401 }))
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 401 })
    expect(requireAuth).toHaveBeenCalledWith(event, ['chat:write'])

    turn.userId = 'user-2'
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 })

    turn.userId = 'user-1'
    validateRoomAccess.mockRejectedValueOnce(Object.assign(new Error('no'), { statusCode: 403 }))
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 })

    turn.status = 'COMPLETED'
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 })
    expectUntouched()
  })

  it.each([
    ['removes the summary that covers the old answer', '2026-06-01T10:05:00Z', true],
    ['keeps a summary that ends before it', '2026-06-01T09:00:00Z', false]
  ])('%s (CW-1342)', async (_label, cursorDate, isRemoved) => {
    const messages: Record<string, any> = {
      'draft-1': { id: 'draft-1', createdAt: new Date('2026-06-01T10:00:00Z'), metadata: {} },
      cursor: { id: 'cursor', createdAt: new Date(cursorDate) }
    }
    db.chatMessage.findUnique.mockImplementation(async ({ where }: any) => messages[where.id])
    db.chatRoom.findUnique.mockResolvedValue({
      metadata: {
        titleGeneratedAt: 'kept',
        historySummary: 'Old answer',
        lastSummarizedMessageId: 'cursor',
        summarizedCount: 6
      }
    })

    await handler(event)

    expect(db.chatRoom.update.mock.calls).toEqual(
      isRemoved
        ? [[{ where: { id: 'room-1' }, data: { metadata: { titleGeneratedAt: 'kept' } } }]]
        : []
    )
  })
})
