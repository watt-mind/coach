import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const { db, tx, checkQuota } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    userMemory: {
      findMany: vi.fn(async (): Promise<any[]> => []),
      update: vi.fn(),
      deleteMany: vi.fn()
    },
    chatTurn: {
      findFirst: vi.fn(),
      findMany: vi.fn(async (): Promise<any[]> => []),
      deleteMany: vi.fn()
    },
    chatTurnToolExecution: { findMany: vi.fn(async (): Promise<any[]> => []) },
    chatMessage: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(async (): Promise<any[]> => []),
      deleteMany: vi.fn(),
      update: vi.fn()
    },
    chatRoom: { findUnique: vi.fn(), update: vi.fn() }
  }
  const db = {
    chatMessage: {
      findUnique: vi.fn(),
      findMany: vi.fn(async (_args?: any): Promise<any[]> => []),
      update: vi.fn()
    },
    chatParticipant: { findUnique: vi.fn() },
    $transaction: vi.fn(async (run: any) => run(tx))
  }
  return { db, tx, checkQuota: vi.fn() }
})
const dispatchTask = vi.hoisted(() => vi.fn(async () => ({ id: 'run-1' })))
vi.mock('../../../../../server/utils/chat/open-turns', () => ({
  countOpenChatTurns: async () => 0
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
const deletePrivateAsset = vi.hoisted(() => vi.fn())

vi.mock('../../../../../server/utils/storage', () => ({ deletePrivateAsset }))

vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    createTurn: vi.fn(async () => ({ id: 'turn-2', status: 'QUEUED' })),
    buildStableRequestMessages: vi.fn(async () => []),
    enqueueTurn: vi.fn()
  }
}))

const handler = (await import('../../../../../server/api/chat/messages/[id].patch')).default as any

const createdAt: Record<string, Date> = {
  'msg-1': new Date('2026-06-01T10:00:00Z'),
  'msg-2': new Date('2026-06-01T10:01:00Z'),
  'msg-3': new Date('2026-06-01T10:02:00Z')
}

const keptMetadata = { title: 'Race prep', titleGeneratedAt: '2026-06-01T10:05:00Z' }

function roomMetadata(cursor: string) {
  return {
    ...keptMetadata,
    historySummary: 'Summary of the old branch',
    lastSummarizedMessageId: cursor,
    summarizedCount: 2,
    lastSummarizedAt: '2026-06-01T10:05:00Z',
    lastSummarizedTokenEstimate: 300
  }
}

async function editSecondMessage(metadata: Record<string, any>) {
  tx.chatRoom.findUnique.mockResolvedValue({ metadata })

  await handler({
    context: { params: { id: 'msg-2' } },
    body: { content: 'Edited', roomId: 'room-1', regenerateFromEdit: true }
  })

  expect(tx.chatRoom.update).toHaveBeenCalledTimes(1)
  return tx.chatRoom.update.mock.calls[0]![0].data
}

describe('PATCH /api/chat/messages/:id history summary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-2',
      roomId: 'room-1',
      senderId: 'user-1',
      content: 'Original',
      metadata: {},
      createdAt: createdAt['msg-2']
    })
    db.chatParticipant.findUnique.mockResolvedValue({
      room: { id: 'room-1', deletedAt: null, createdAt: new Date('2026-05-01T00:00:00Z') }
    })
    tx.chatMessage.findUnique.mockImplementation(async ({ where }: any) =>
      createdAt[where.id] ? { createdAt: createdAt[where.id] } : null
    )
  })

  it.each([
    ['is the edited message', 'msg-2'],
    ['is after the edited message', 'msg-3'],
    ['no longer exists', 'msg-gone']
  ])('removes the summary when the cursor %s', async (_label, cursor) => {
    const data = await editSecondMessage(roomMetadata(cursor))

    expect(data.metadata).toEqual(keptMetadata)
  })

  it('looks up the cursor before the downstream messages are deleted', async () => {
    await editSecondMessage(roomMetadata('msg-3'))

    expect(tx.chatMessage.findUnique.mock.invocationCallOrder[0]).toBeLessThan(
      tx.chatMessage.deleteMany.mock.invocationCallOrder[0]!
    )
  })

  it('keeps the summary when the edited message is after the cursor', async () => {
    const data = await editSecondMessage(roomMetadata('msg-1'))

    expect(data).not.toHaveProperty('metadata')
  })

  it('leaves the metadata alone when the room has no summary', async () => {
    const data = await editSecondMessage(keptMetadata)

    expect(data).not.toHaveProperty('metadata')
  })

  it('answers 429 and deletes nothing when the chat allowance is used up (CW-1242)', async () => {
    checkQuota.mockRejectedValueOnce(
      Object.assign(new Error('Quota exceeded for chat.'), { statusCode: 429 })
    )

    await expect(
      handler({
        context: { params: { id: 'msg-2' } },
        body: { content: 'Edited', roomId: 'room-1', regenerateFromEdit: true }
      })
    ).rejects.toMatchObject({ statusCode: 429, message: 'Quota exceeded for chat.' })

    expect(checkQuota).toHaveBeenCalledWith('user-1', 'chat', { reserved: 0 })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(db.chatMessage.update).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/chat/messages/:id without a new answer (CW-1543)', () => {
  const edit = (content: string) =>
    handler({ context: { params: { id: 'msg-2' } }, body: { content, roomId: 'room-1' } })

  beforeEach(() => {
    vi.clearAllMocks()
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-2',
      roomId: 'room-1',
      senderId: 'user-1',
      content: 'My target is 3:45',
      metadata: {},
      createdAt: createdAt['msg-2']
    })
    db.chatParticipant.findUnique.mockResolvedValue({
      room: { id: 'room-1', deletedAt: null, createdAt: new Date('2026-05-01T00:00:00Z') }
    })
    tx.chatMessage.findUnique.mockImplementation(async ({ where }: any) => ({
      createdAt: createdAt[where.id]
    }))
    tx.chatMessage.update.mockResolvedValue({ id: 'msg-2' })
  })

  it('rebuilds a summary that covers the message', async () => {
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: roomMetadata('msg-3') })

    await expect(edit('My target is 4:15')).resolves.toMatchObject({ message: { id: 'msg-2' } })

    expect(tx.chatRoom.update).toHaveBeenCalledWith({
      where: { id: 'room-1' },
      data: { metadata: keptMetadata }
    })
    expect(dispatchTask).toHaveBeenCalledWith('summarize-chat', {
      roomId: 'room-1',
      userId: 'user-1'
    })
  })

  it.each([
    ['the summary ends before it', 'msg-1', 'My target is 4:15'],
    ['the text stays the same', 'msg-3', 'My target is 3:45']
  ])('keeps the summary when %s', async (_label, cursor, content) => {
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: roomMetadata(cursor) })

    await edit(content)

    expect(tx.chatMessage.update).toHaveBeenCalledTimes(1)
    expect(tx.chatRoom.update).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('removes the automatic facts that rest on the message alone', async () => {
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: {} })
    const fact = (id: string, sourceMessageIds: string[], extra: any = {}) => ({
      id,
      source: 'AUTO',
      pinned: false,
      updatedAt: createdAt['msg-1'],
      ...extra,
      metadata: { sourceMessageIds, ...extra.metadata }
    })
    tx.userMemory.findMany.mockResolvedValueOnce([
      fact('only-here', ['msg-2']),
      fact('elsewhere-too', ['msg-1', 'msg-2']),
      fact('other', ['msg-1']),
      fact('pinned', ['msg-2'], { pinned: true }),
      fact('edited-by-hand', ['msg-2'], { metadata: { changedByUser: true } }),
      { id: 'older', source: 'AUTO', pinned: false, metadata: { extraction: 'llm' } }
    ])

    await edit("I don't own an indoor bike")

    expect(tx.userMemory.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['only-here'] } } })
    expect(tx.userMemory.update.mock.calls).toEqual([
      [
        {
          where: { id: 'elsewhere-too' },
          data: { metadata: { sourceMessageIds: ['msg-1'] }, updatedAt: createdAt['msg-1'] }
        }
      ]
    ])
  })
})

describe('PATCH /api/chat/messages/:id attached files', () => {
  const file = (name: string) => ({
    url: `https://storage.googleapis.com/private-files/chat/user-1/${name}.jpg`,
    mediaType: 'image/jpeg'
  })
  const edit = () =>
    handler({
      context: { params: { id: 'msg-2' } },
      body: { content: 'Edited', roomId: 'room-1', regenerateFromEdit: true }
    })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('GCS_PRIVATE_BUCKET_NAME', 'private-files')
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-2',
      roomId: 'room-1',
      senderId: 'user-1',
      content: 'Original',
      metadata: {},
      createdAt: createdAt['msg-2']
    })
    db.chatParticipant.findUnique.mockResolvedValue({
      room: { id: 'room-1', deletedAt: null, createdAt: new Date('2026-05-01T00:00:00Z') }
    })
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: {} })
    tx.chatMessage.findMany.mockResolvedValueOnce([
      { files: [file('gone'), file('shared')] },
      { files: null }
    ])
    db.chatMessage.findMany.mockResolvedValueOnce([{ files: [file('shared')] }])
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('deletes the files that only the removed messages used, after the commit', async () => {
    db.$transaction.mockImplementationOnce(async (run: any) => {
      const result = await run(tx)
      expect(db.chatMessage.findMany).not.toHaveBeenCalled()
      expect(deletePrivateAsset).not.toHaveBeenCalled()
      return result
    })

    await edit()

    expect(deletePrivateAsset.mock.calls.map(([path]) => path)).toEqual(['chat/user-1/gone.jpg'])
    expect(db.chatMessage.findMany.mock.calls[0]).toMatchObject([
      { where: { senderId: 'user-1', room: { deletedAt: null } } }
    ])
    expect(tx.chatMessage.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.chatMessage.deleteMany.mock.invocationCallOrder[0]!
    )
  })

  it('still regenerates when a file cannot be deleted', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    deletePrivateAsset.mockRejectedValueOnce(new Error('unavailable'))

    await expect(edit()).resolves.toMatchObject({ success: true, turnId: 'turn-2' })
    expect(log).toHaveBeenCalledTimes(1)
    log.mockRestore()
  })
})

describe('PATCH /api/chat/messages/:id changes that are already saved (CW-1411)', () => {
  const execution = (toolName: string, extra: any = {}) => ({
    id: `execution-${toolName}`,
    createdAt: new Date('2026-06-01T10:01:30Z'),
    toolName,
    status: 'COMPLETED',
    result: { id: `${toolName}-1` },
    metadata: { args: { volume_ml: 500 } },
    ...extra
  })

  it('keeps them with the message before their record is deleted', async () => {
    vi.clearAllMocks()
    const earlier = { toolName: 'log_nutrition_meal', args: {}, result: {} }
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-2',
      roomId: 'room-1',
      senderId: 'user-1',
      content: 'Log 500 ml',
      metadata: { keptChanges: [earlier] },
      createdAt: createdAt['msg-2']
    })
    db.chatParticipant.findUnique.mockResolvedValue({
      room: { id: 'room-1', deletedAt: null, createdAt: new Date('2026-05-01T00:00:00Z') }
    })
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: {} })
    tx.chatTurnToolExecution.findMany.mockResolvedValueOnce([
      execution('get_nutrition_log'),
      execution('log_hydration_intake'),
      execution('log_hydration_intake', { metadata: { cachedResult: true } }),
      execution('create_chart'),
      execution('update_workout', { result: { success: false } }),
      execution('create_planned_workout', { status: 'STARTED', result: null })
    ])

    await handler({
      context: { params: { id: 'msg-2' } },
      body: { content: 'Log 750 ml', roomId: 'room-1', regenerateFromEdit: true }
    })

    const args = { volume_ml: 500 }
    const keptChanges = [
      earlier,
      { toolName: 'log_hydration_intake', args, result: { id: 'log_hydration_intake-1' } },
      { toolName: 'create_planned_workout', args, uncertain: true }
    ]
    expect(tx.chatMessage.update.mock.calls[0]![0].data.metadata).toMatchObject({ keptChanges })
    // The turn is added to the metadata afterwards.
    expect(db.chatMessage.update.mock.calls[0]![0].data.metadata).toMatchObject({ keptChanges })
    expect(tx.chatTurnToolExecution.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.chatTurn.deleteMany.mock.invocationCallOrder[0]!
    )
  })

  describe('of retried and edited messages (CW-1423)', () => {
    const edit = () =>
      handler({
        context: { params: { id: 'msg-2' } },
        body: { content: 'Edited', roomId: 'room-1', regenerateFromEdit: true }
      })
    const kept = () => tx.chatMessage.update.mock.calls[0]![0].data.metadata.keptChanges

    beforeEach(() => {
      vi.clearAllMocks()
      tx.chatRoom.findUnique.mockResolvedValue({ metadata: {} })
      db.chatParticipant.findUnique.mockResolvedValue({
        room: { id: 'room-1', deletedAt: null, createdAt: new Date('2026-05-01T00:00:00Z') }
      })
      db.chatMessage.findUnique.mockResolvedValue({
        id: 'msg-2',
        roomId: 'room-1',
        senderId: 'user-1',
        content: 'Log 500 ml',
        metadata: {},
        createdAt: createdAt['msg-2'],
        turn: { lineageId: 'lineage-1' }
      })
    })

    it('covers the own turn of the message, which a retry can save in the same millisecond', async () => {
      await edit()

      const discarded = {
        roomId: 'room-1',
        OR: [{ createdAt: { gt: createdAt['msg-2'] } }, { userMessageId: 'msg-2' }]
      }
      expect(tx.chatTurn.findFirst.mock.calls[0]![0].where).toMatchObject(discarded)
      expect(tx.chatTurn.deleteMany).toHaveBeenCalledWith({ where: discarded })
      // Earlier attempts stay, but what they saved counts too.
      const [query] = tx.chatTurnToolExecution.findMany.mock.calls[0] as any[]
      expect(query.where.turn).toEqual({ OR: [discarded, { lineageId: 'lineage-1' }] })
    })

    it('takes over what removed messages kept from their own edits, once and in order', async () => {
      const water = {
        id: 'e-water',
        at: '2026-06-01T10:03:00.000Z',
        toolName: 'log_hydration_intake',
        args: { volume_ml: 250 },
        result: {}
      }
      // From before the id was stored
      const oldMeal = { toolName: 'log_nutrition_meal', args: {}, result: {} }
      const removed = (keptChanges: any[]) => ({
        files: null,
        createdAt: createdAt['msg-3'],
        metadata: { keptChanges }
      })
      tx.chatMessage.findMany.mockResolvedValueOnce([
        removed([oldMeal, oldMeal, water]),
        // Its retry
        removed([oldMeal, oldMeal, water]),
        { files: null, createdAt: createdAt['msg-3'], metadata: null }
      ])
      tx.chatTurnToolExecution.findMany.mockResolvedValueOnce([
        execution('create_planned_workout'),
        execution('log_hydration_intake', { id: 'e-water' }),
        execution('delete_hydration', { createdAt: new Date('2026-06-01T10:05:00Z') })
      ])

      await edit()

      expect(kept().map(({ toolName }: any) => toolName)).toEqual([
        'create_planned_workout',
        'log_nutrition_meal',
        'log_nutrition_meal',
        'log_hydration_intake',
        'delete_hydration'
      ])
      expect(tx.chatMessage.findMany.mock.invocationCallOrder[0]).toBeLessThan(
        tx.chatMessage.deleteMany.mock.invocationCallOrder[0]!
      )
    })
  })
})

describe('PATCH /api/chat/messages/:id answers to an earlier question (CW-1437)', () => {
  const later = (id: string, senderId: string, questionId: string | null, metadata: any = {}) => ({
    id,
    senderId,
    metadata,
    files: null,
    createdAt: createdAt['msg-3'],
    turn: questionId && { userMessageId: questionId }
  })

  const edit = async (messages: any[], turns: any[] = []) => {
    vi.clearAllMocks()
    db.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-2',
      roomId: 'room-1',
      senderId: 'user-1',
      content: 'Original',
      metadata: {},
      createdAt: createdAt['msg-2']
    })
    db.chatParticipant.findUnique.mockResolvedValue({
      room: { id: 'room-1', deletedAt: null, createdAt: new Date('2026-05-01T00:00:00Z') }
    })
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: {} })
    tx.chatMessage.findMany.mockResolvedValueOnce(messages)
    tx.chatTurn.findMany.mockResolvedValueOnce(turns)
    await handler({
      context: { params: { id: 'msg-2' } },
      body: { content: 'Edited', roomId: 'room-1', regenerateFromEdit: true }
    })
    return tx.chatMessage.deleteMany.mock.calls[0]![0].where.id.in
  }

  it('keeps an answer that was saved after the edited message was sent', async () => {
    const deleted = await edit([
      later('answer-1', 'ai_agent', 'msg-1'),
      later('result-1', 'system_tool', 'msg-1'),
      later('answer-2', 'ai_agent', 'msg-2'),
      later('msg-3', 'user-1', 'msg-3'),
      later('answer-3', 'ai_agent', 'msg-3'),
      later('no-turn', 'ai_agent', null)
    ])

    expect(deleted).toEqual(['answer-2', 'msg-3', 'answer-3', 'no-turn'])
  })

  it('keeps the approval of an action with the answer that prepared it', async () => {
    const pending = (toolCallId: string) => ({ pendingApprovals: [{ toolCallId }] })
    const approval = (toolCallId: string) => ({
      toolResponse: [{ type: 'tool-approval-response', toolCallId }]
    })
    const deleted = await edit(
      [
        later('answer-1', 'ai_agent', 'msg-1', pending('call-1')),
        later('answer-2', 'ai_agent', 'msg-2', pending('call-2')),
        later('approval-1', 'system_tool', 'approval-1', approval('call-1')),
        later('done-1', 'ai_agent', 'approval-1'),
        later('approval-2', 'system_tool', 'approval-2', approval('call-2')),
        later('done-2', 'ai_agent', 'approval-2')
      ],
      [
        { id: 'turn-1', userMessageId: 'msg-1' },
        { id: 'turn-2', userMessageId: 'msg-2' },
        { id: 'turn-a1', userMessageId: 'approval-1' },
        { id: 'turn-a2', userMessageId: 'approval-2' }
      ]
    )

    expect(deleted).toEqual(['answer-2', 'approval-2', 'done-2'])
    expect(tx.chatTurn.deleteMany.mock.calls[0]![0].where.id).toEqual({
      notIn: ['turn-1', 'turn-a1']
    })
    // The new history ends at the edited message, so the note has to name what approval-1 saved.
    const [query] = tx.chatTurnToolExecution.findMany.mock.calls[0] as any[]
    expect(query.where.turn.OR).toContainEqual({ id: { in: ['turn-a1'] } })
  })

  it('removes tool results from before turns with the answer they belong to', async () => {
    const result = { toolResponse: [{ type: 'tool-result', toolCallId: 'call-1', result: {} }] }
    const denial = { toolResponse: [{ type: 'tool-approval-response', toolCallId: 'call-0' }] }
    const deleted = await edit([
      later('answer-2', 'ai_agent', null, { toolCalls: [{ toolCallId: 'call-1' }] }),
      later('result-2', 'system_tool', null, result),
      later('denial-1', 'system_tool', null, denial)
    ])

    expect(deleted).toEqual(['answer-2', 'result-2'])
  })
})
