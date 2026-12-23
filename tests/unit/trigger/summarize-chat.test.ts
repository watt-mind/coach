import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, tx, memory } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    chatRoom: { findUnique: vi.fn(), update: vi.fn() },
    chatMessage: { findMany: vi.fn() }
  }
  const db = {
    chatRoom: { findUnique: vi.fn() },
    chatMessage: { findMany: vi.fn() },
    llmUsage: { create: vi.fn() },
    $transaction: vi.fn(async (run: any) => run(tx))
  }
  return { db, tx, memory: { listMemories: vi.fn(), saveMemoryCandidates: vi.fn() } }
})

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { info: vi.fn(), error: vi.fn() },
  task: (config: any) => config
}))
vi.mock('ai', () => ({
  generateText: vi.fn(async () => ({ text: 'New summary', usage: {} }))
}))
vi.mock('@ai-sdk/google', () => ({ createGoogle: () => () => ({}) }))
vi.mock('../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../server/utils/ai-config', () => ({ calculateLlmCost: () => 0 }))
vi.mock('../../../server/utils/chat/memory-extraction', () => ({
  extractMemoryCandidatesFromConversation: vi.fn(async () => ({ candidates: [{}] }))
}))
vi.mock('../../../server/utils/services/userMemoryService', () => ({ userMemoryService: memory }))

const { summarizeChatTask } = await import('../../../trigger/summarize-chat')
const run = () => (summarizeChatTask as any).run({ roomId: 'room-1', userId: 'user-1' })

const messages = [1, 2, 3, 4].map((n) => ({
  id: `msg-${n}`,
  senderId: n % 2 ? 'user-1' : 'ai_agent',
  content: `message ${n}`
}))

describe('summarizeChatTask writes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.chatRoom.findUnique.mockResolvedValue({ name: 'Race prep', metadata: {} })
    db.chatMessage.findMany.mockResolvedValue(messages)
    tx.chatRoom.findUnique.mockResolvedValue({ metadata: { pinned: true } })
    tx.chatMessage.findMany.mockResolvedValue(messages)
    memory.listMemories.mockResolvedValue([])
  })

  it('writes the summary onto the current metadata', async () => {
    await expect(run()).resolves.toMatchObject({ success: true })

    expect(tx.chatRoom.update.mock.calls[0]![0].data.metadata).toMatchObject({
      pinned: true,
      historySummary: 'New summary',
      lastSummarizedMessageId: 'msg-4'
    })
    expect(memory.saveMemoryCandidates).toHaveBeenCalled()
  })

  it.each([
    ['a message was edited', [{ ...messages[0], content: 'edited' }, ...messages.slice(1)]],
    ['the later messages were discarded', messages.slice(0, 1)]
  ])('writes nothing when %s during the run', async (_label, current) => {
    tx.chatMessage.findMany.mockResolvedValue(current)

    await expect(run()).resolves.toEqual({ success: false, reason: 'conversation_changed' })

    expect(tx.chatRoom.update).not.toHaveBeenCalled()
    expect(memory.saveMemoryCandidates).not.toHaveBeenCalled()
  })
})
