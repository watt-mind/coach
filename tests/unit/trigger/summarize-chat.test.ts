import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../server/utils/db'
import { generateText } from 'ai'
import { summarizeChatTask } from '../../../trigger/summarize-chat'
import { extractMemoryCandidatesFromConversation } from '../../../server/utils/chat/memory-extraction'
import { getUserAiSettings } from '../../../server/utils/ai-user-settings'
import { userMemoryService } from '../../../server/utils/services/userMemoryService'

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { info: vi.fn(), error: vi.fn() },
  task: (config: any) => config
}))
vi.mock('@ai-sdk/google', () => ({ createGoogle: () => (model: string) => model }))
vi.mock('ai', () => ({ generateText: vi.fn() }))
vi.mock('../../../server/utils/ai-operation-settings', () => ({
  getSmallJobModelId: async () => 'gemini-3.1-flash-lite'
}))
vi.mock('../../../server/utils/chat/memory-extraction', () => ({
  extractMemoryCandidatesFromConversation: vi.fn()
}))
vi.mock('../../../server/utils/services/userMemoryService', () => ({
  userMemoryService: {
    listMemories: vi.fn(),
    saveMemoryCandidates: vi.fn(),
    lockUserMemories: vi.fn()
  }
}))
const { dispatchTask } = vi.hoisted(() => ({ dispatchTask: vi.fn() }))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../server/utils/ai-user-settings', () => ({ getUserAiSettings: vi.fn() }))
vi.mock('../../../server/utils/db', () => {
  const client: any = {
    chatRoom: { findUnique: vi.fn(), update: vi.fn() },
    chatMessage: { findMany: vi.fn(), findUnique: vi.fn() },
    chatTurn: { findMany: vi.fn(async () => []) },
    user: { findUnique: vi.fn(async () => ({ timezone: 'Europe/Budapest' })) },
    llmUsage: { create: vi.fn() },
    $queryRaw: vi.fn()
  }
  client.$transaction = vi.fn(async (run: any) => run(client))
  return { prisma: client }
})

const run = (forceRename: boolean) =>
  (summarizeChatTask as any).run({ roomId: 'room', userId: 'user', forceRename })

/** A room summarized through its latest message: nothing is new, `history` is what exists. */
const summarizedRoom = (history: any[]) => {
  vi.mocked(prisma.chatMessage.findMany).mockImplementation((async (args: any) =>
    args.where.createdAt || args.where.id ? [] : [...history]) as any)
}

describe('summarize-chat forced rename', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserAiSettings).mockResolvedValue({ aiMemoryEnabled: true } as any)
    vi.mocked(prisma.chatRoom.findUnique).mockResolvedValue({
      name: 'Old name',
      metadata: { lastSummarizedMessageId: 'm2', titleGeneratedAt: '2026-01-01T00:00:00Z' }
    } as any)
    vi.mocked(prisma.chatMessage.findUnique).mockResolvedValue({ createdAt: new Date() } as any)
    vi.mocked(generateText).mockResolvedValue({ text: '"Marathon Plan"', usage: {} } as any)
  })

  it('names a chat with no new messages from the existing conversation', async () => {
    summarizedRoom([
      { id: 'm2', senderId: 'ai_agent', content: 'Here is a plan' },
      { id: 'm1', senderId: 'user', content: 'Plan my marathon' }
    ])

    await expect(run(true)).resolves.toMatchObject({ success: true, newTitle: 'Marathon Plan' })

    expect(vi.mocked(generateText).mock.calls[0]![0].prompt).toBe(
      'User: Plan my marathon\n\nAssistant: Here is a plan'
    )
    const { data } = vi.mocked(prisma.chatRoom.update).mock.calls[0]![0] as any
    expect(data.name).toBe('Marathon Plan')
    expect(data.metadata.lastSummarizedMessageId).toBe('m2')
    expect(data.metadata.titleGeneratedAt).not.toBe('2026-01-01T00:00:00Z')
  })

  it('stays up to date without a rename request', async () => {
    summarizedRoom([{ id: 'm1', senderId: 'user', content: 'Plan my marathon' }])

    await expect(run(false)).resolves.toMatchObject({ reason: 'up_to_date' })
    expect(generateText).not.toHaveBeenCalled()
  })

  it('does nothing for an empty room', async () => {
    summarizedRoom([])

    await expect(run(true)).resolves.toMatchObject({ reason: 'up_to_date' })
    expect(generateText).not.toHaveBeenCalled()
  })
})

describe('summarize-chat incremental summary', () => {
  const batch = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `new-${i}`,
      senderId: i % 2 ? 'ai_agent' : 'user',
      content: `New context ${i}`
    }))
  const newMessages = (list: any[]) =>
    vi.mocked(prisma.chatMessage.findMany).mockResolvedValue(list as any)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.chatRoom.findUnique).mockResolvedValue({
      name: 'Training',
      metadata: {
        historySummary: 'Previous goals',
        lastSummarizedMessageId: 'old',
        summarizedCount: 80,
        titleGeneratedAt: '2026-01-01T00:00:00Z'
      }
    } as any)
    vi.mocked(prisma.chatMessage.findUnique).mockResolvedValue({ createdAt: new Date() } as any)
    vi.mocked(generateText).mockResolvedValue({ text: 'Updated goals', usage: {} } as any)
    vi.mocked(userMemoryService.listMemories).mockResolvedValue([])
    vi.mocked(extractMemoryCandidatesFromConversation).mockResolvedValue({ candidates: [] } as any)
    vi.mocked(getUserAiSettings).mockResolvedValue({ aiMemoryEnabled: true } as any)
  })

  it('summarizes without collecting memories while memory is off', async () => {
    vi.mocked(getUserAiSettings).mockResolvedValue({ aiMemoryEnabled: false } as any)
    newMessages(batch(12))

    await expect(run(false)).resolves.toMatchObject({ success: true, summary: 'Updated goals' })

    expect(extractMemoryCandidatesFromConversation).not.toHaveBeenCalled()
    expect(userMemoryService.saveMemoryCandidates).not.toHaveBeenCalled()
  })

  it('builds on the previous summary and advances the cursor and count', async () => {
    newMessages(batch(12))

    await run(false)

    const call = vi.mocked(generateText).mock.calls[0]![0] as any
    expect(call.instructions).toContain('Previous goals')
    expect(call.prompt).toContain('New context 0')
    expect(prisma.chatMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 50, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    )
    const { data } = vi.mocked(prisma.chatRoom.update).mock.calls[0]![0] as any
    expect(data.metadata).toMatchObject({
      historySummary: 'Updated goals',
      lastSummarizedMessageId: 'new-11',
      summarizedCount: 92
    })
  })

  it('continues after the last message of the same time', async () => {
    const createdAt = new Date('2026-03-01T10:00:00Z')
    vi.mocked(prisma.chatMessage.findUnique).mockResolvedValue({ createdAt } as any)
    newMessages(batch(12))

    await run(false)

    expect(vi.mocked(prisma.chatMessage.findMany).mock.calls[0]![0]!.where).toEqual({
      roomId: 'room',
      createdAt: { gte: createdAt },
      OR: [{ createdAt: { gt: createdAt } }, { id: { gt: 'old' } }]
    })
  })

  it('gives the summary the local dates and what the tools did', async () => {
    const createdAt = new Date('2026-03-01T23:30:00Z')
    newMessages([
      ...batch(12).map((message) => ({ ...message, createdAt })),
      {
        id: 'result',
        senderId: 'system_tool',
        content: '',
        createdAt,
        metadata: {
          toolResponse: [
            { type: 'tool-result', toolName: 'move_workout', result: { error: 'Not found' } }
          ]
        }
      }
    ])

    await run(false)

    const { prompt } = vi.mocked(generateText).mock.calls[0]![0] as any
    expect(prompt).toContain('[2026-03-02 00:30] User: New context 0')
    expect(prompt).toContain('[2026-03-02 00:30] Tool result: move_workout: failed: Not found')
    expect(prompt).not.toContain('User: \n')
  })

  it('saves extracted memories in the transaction that moves the cursor', async () => {
    newMessages(batch(12))
    const candidates = [{ content: 'Prefers mornings' }]
    vi.mocked(extractMemoryCandidatesFromConversation).mockResolvedValue({ candidates } as any)
    let inTransaction = false
    let savedInTransaction = false
    vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: any) => {
      inTransaction = true
      const result = await run(prisma)
      inTransaction = false
      return result
    }) as any)
    vi.mocked(userMemoryService.saveMemoryCandidates).mockImplementationOnce((async () => {
      savedInTransaction = inTransaction
      throw new Error('save failed')
    }) as any)

    await expect(run(false)).rejects.toThrow('save failed')

    expect(savedInTransaction).toBe(true)
    // Memories of other rooms stay out of this one.
    expect(userMemoryService.listMemories).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user', visibleInRoom: expect.any(String) })
    )
    expect(userMemoryService.saveMemoryCandidates).toHaveBeenCalledWith({
      userId: 'user',
      candidates,
      tx: prisma
    })
  })

  it.each([
    ['enough is left for the next one', 50, 30, 1],
    ['the rest is too short for a summary', 50, 11, 0],
    ['nothing is left', 50, 0, 0],
    ['the batch was not full', 49, 30, 0]
  ])('continues a backlog only when %s (CW-1543)', async (_label, first, rest, runs) => {
    const list = batch(first)
    vi.mocked(prisma.chatMessage.findMany)
      .mockResolvedValueOnce(list as any)
      .mockResolvedValueOnce(list as any)
      .mockResolvedValueOnce(batch(rest) as any)

    await expect(run(true)).resolves.toMatchObject({ success: true })

    expect(dispatchTask.mock.calls).toEqual(
      Array(runs).fill(['summarize-chat', { roomId: 'room', userId: 'user' }])
    )
  })

  it('stops before an answer that is still being written', async () => {
    const list = batch(14).map((message, i) => ({ ...message, turnId: `turn-${i >> 1}` }))
    newMessages(list)
    // The question of the open turn has no turn id yet, its answer has.
    list[12]!.turnId = null as any
    vi.mocked(prisma.chatTurn.findMany).mockResolvedValueOnce([
      { id: 'turn-6', userMessageId: 'new-12' }
    ] as any)

    await expect(run(false)).resolves.toMatchObject({ success: true })

    const { prompt } = vi.mocked(generateText).mock.calls[0]![0] as any
    expect(prompt).toContain('New context 11')
    expect(prompt).not.toContain('New context 12')
    const { data } = vi.mocked(prisma.chatRoom.update).mock.calls[0]![0] as any
    expect(data.metadata.lastSummarizedMessageId).toBe('new-11')
  })

  it('discards its result when an answer changed meanwhile', async () => {
    const list = batch(12)
    vi.mocked(prisma.chatMessage.findMany)
      .mockResolvedValueOnce(list as any)
      .mockResolvedValueOnce(
        list.map((m) => (m.id === 'new-11' ? { ...m, content: 'Rewritten' } : m)) as any
      )

    await expect(run(false)).resolves.toMatchObject({ reason: 'conversation_changed' })
    expect(prisma.chatRoom.update).not.toHaveBeenCalled()
  })

  it('leaves the cursor alone below both thresholds', async () => {
    newMessages(batch(11))

    await run(false)

    expect(generateText).not.toHaveBeenCalled()
    const { data } = vi.mocked(prisma.chatRoom.update).mock.calls[0]![0] as any
    expect(data.metadata).toMatchObject({ lastSummarizedMessageId: 'old', summarizedCount: 80 })
  })

  it('discards its result when another run moved the cursor first', async () => {
    newMessages(batch(12))
    vi.mocked(prisma.chatRoom.findUnique)
      .mockResolvedValueOnce({
        name: 'Training',
        metadata: { historySummary: 'Previous goals', lastSummarizedMessageId: 'old' }
      } as any)
      .mockResolvedValue({ metadata: { lastSummarizedMessageId: 'newer' } } as any)

    await expect(run(false)).resolves.toMatchObject({ reason: 'conversation_changed' })
    expect(prisma.chatRoom.update).not.toHaveBeenCalled()
  })

  it('keeps the stored summary when Gemini blocks the new one', async () => {
    vi.mocked(prisma.chatMessage.findMany).mockResolvedValue(
      Array.from({ length: 60 }, (_, i) => ({
        id: `n${i}`,
        senderId: i % 2 ? 'ai_agent' : 'user',
        content: `Message ${i} `.repeat(50)
      })) as any
    )
    vi.mocked(generateText).mockResolvedValue({
      text: '',
      finishReason: 'content-filter',
      usage: {}
    } as any)

    await expect(run(false)).rejects.toThrow('blocked by a content filter')
    expect(prisma.chatRoom.update).not.toHaveBeenCalled()
  })

  it('runs summary, title, and memory extraction in parallel with abort signals', async () => {
    newMessages(batch(12))
    let inFlight = 0
    let maxInFlight = 0
    const seenSignals: unknown[] = []

    const deferred = () => {
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }
    const gate = deferred()

    vi.mocked(generateText).mockImplementation((async (opts: any) => {
      seenSignals.push(opts.abortSignal)
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (maxInFlight >= 3) gate.resolve()
      await gate.promise
      inFlight--
      return {
        text: opts.instructions.includes('title') ? 'Race Prep' : 'Summary text',
        usage: { inputTokens: 10, outputTokens: 5 }
      }
    }) as any)

    vi.mocked(extractMemoryCandidatesFromConversation).mockImplementation((async () => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (maxInFlight >= 3) gate.resolve()
      await gate.promise
      inFlight--
      return { candidates: [{ content: 'Trains in mornings' }] }
    }) as any)

    const result = await run(true)
    expect(result).toMatchObject({
      success: true,
      summary: 'Summary text',
      newTitle: 'Race Prep'
    })
    expect(maxInFlight).toBe(3)
    expect(seenSignals).toHaveLength(2)
    for (const signal of seenSignals) {
      expect(signal).toBeInstanceOf(AbortSignal)
    }
  })

  it('keeps and saves the paid summary when title generation or memory extraction fails', async () => {
    newMessages(batch(12))
    vi.mocked(generateText).mockImplementation((async (opts: any) => {
      if (opts.instructions.includes('title')) {
        throw new Error('title model timeout')
      }
      return { text: 'Paid summary text', usage: { inputTokens: 20, outputTokens: 10 } }
    }) as any)
    vi.mocked(extractMemoryCandidatesFromConversation).mockRejectedValueOnce(
      new Error('memory extraction failed')
    )

    const result = await run(true)

    expect(result).toMatchObject({
      success: true,
      summary: 'Paid summary text',
      newTitle: null
    })
    const { data } = vi.mocked(prisma.chatRoom.update).mock.calls[0]![0] as any
    expect(data.metadata.historySummary).toBe('Paid summary text')
    expect(data.name).toBeUndefined()
  })
})
