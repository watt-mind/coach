import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../server/utils/db'
import { generateText } from 'ai'
import { summarizeChatTask } from '../../../trigger/summarize-chat'

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { info: vi.fn(), error: vi.fn() },
  task: (config: any) => config
}))
vi.mock('@ai-sdk/google', () => ({ createGoogle: () => (model: string) => model }))
vi.mock('ai', () => ({ generateText: vi.fn() }))
vi.mock('../../../server/utils/ai-config', () => ({ calculateLlmCost: () => 0 }))
vi.mock('../../../server/utils/chat/memory-extraction', () => ({
  extractMemoryCandidatesFromConversation: vi.fn()
}))
vi.mock('../../../server/utils/services/userMemoryService', () => ({
  userMemoryService: { listMemories: vi.fn(), saveMemoryCandidates: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => {
  const client: any = {
    chatRoom: { findUnique: vi.fn(), update: vi.fn() },
    chatMessage: { findMany: vi.fn(), findUnique: vi.fn() },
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
