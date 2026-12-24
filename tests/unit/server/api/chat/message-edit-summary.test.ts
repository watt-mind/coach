import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const { db, tx, checkQuota } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    chatTurn: { findFirst: vi.fn(), deleteMany: vi.fn() },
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

    expect(checkQuota).toHaveBeenCalledWith('user-1', 'chat')
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(db.chatMessage.update).not.toHaveBeenCalled()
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
