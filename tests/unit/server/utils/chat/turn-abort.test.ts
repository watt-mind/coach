import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'

const h = vi.hoisted(() => {
  process.env.CHAT_TURN_EXECUTION_TIMEOUT_MS = '150'
  process.env.CHAT_TURN_HEARTBEAT_INTERVAL_MS = '40'
  return {
    model: undefined as any,
    owned: true,
    failedCompletions: 0,
    statuses: [] as Array<{ status: string; extra: any }>,
    summary: vi.fn()
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    chatTurn: {
      findUnique: async () => ({
        id: 'turn-1',
        roomId: 'room-1',
        userId: 'user-1',
        runId: 'run-1',
        metadata: {},
        room: { metadata: {}, deletedAt: null, name: 'Chat', _count: { messages: 1 } }
      }),
      updateMany: async () => ({ count: 0 })
    },
    llmUsage: { create: async () => ({}), update: async () => ({}) }
  }
}))
vi.mock('../../../../../server/utils/services/chatTurnService', () => {
  const lease = async () => ({ count: h.owned ? 1 : 0 })
  return {
    chatTurnService: {
      resolveExecutionRequest: async () => null,
      mergeTurnMetadata: (_turn: any, metadata: any) => metadata,
      getRequestSnapshot: () => ({
        content: 'Hello',
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] }]
      }),
      tryStartExecution: async () => true,
      recordEvent: async () => ({}),
      heartbeatWithTelemetry: lease,
      heartbeat: lease,
      startLlmUsage: async () => ({ id: 'usage-1' }),
      createAssistantDraft: async () => ({
        id: 'draft-1',
        content: ' ',
        createdAt: new Date(),
        metadata: {}
      }),
      updateAssistantDraft: async ({ content, metadata }: any) => ({
        id: 'draft-1',
        content,
        createdAt: new Date(),
        metadata
      }),
      updateStatusIfOwned: async (_id: string, _run: string, status: string, extra: any) => {
        if (status === 'COMPLETED' && h.failedCompletions-- > 0) throw new Error('db down')
        if (h.owned) h.statuses.push({ status, extra })
        return lease()
      }
    }
  }
})
vi.mock('../../../../../server/utils/gemini-provider', () => ({
  createGeminiProvider: () => () => h.model
}))
vi.mock('../../../../../server/utils/ai-operation-settings', () => ({
  getLlmOperationSettings: async () => ({ model: 'flash', modelId: 'gemini-test' })
}))
vi.mock('../../../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiModelPreference: 'flash', aiMemoryEnabled: false })
}))
vi.mock('../../../../../server/utils/ai-tools', () => ({ getToolsWithContext: () => ({}) }))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../../server/utils/services/chatContextService', () => ({
  buildAthleteContext: async () => ({ systemInstruction: 'Coach' })
}))
vi.mock('../../../../../server/utils/services/userMemoryService', () => ({
  userMemoryService: {
    composePromptMemoryBlock: async () => ({ globalBlock: '', roomBlock: '' })
  }
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: async () => ({}) }))
vi.mock('../../../../../server/utils/ws-state', () => ({ sendToUser: async () => {} }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: h.summary }))
vi.mock('../../../../../server/utils/chat/approval-continuation', () => ({
  denyCancelledApproval: async (_room: string, messages: any[]) => messages
}))
vi.mock('../../../../../server/utils/chat/skills', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  classifyChatSkills: async () => ({
    skillIds: ['general_chat'],
    confidence: 1,
    useTools: false
  })
}))

const { executeChatTurn } = await import('../../../../../server/utils/chat/turn-executor')

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 }
}

/** Streams one word and then either ends or waits until the request is aborted. */
function streamingModel(ends: boolean) {
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }: any) => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] })
          controller.enqueue({ type: 'text-start', id: '1' })
          controller.enqueue({ type: 'text-delta', id: '1', delta: 'Hello' })
          if (ends) {
            controller.enqueue({ type: 'text-end', id: '1' })
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage
            })
            controller.close()
          } else {
            abortSignal.addEventListener('abort', () =>
              controller.error(new DOMException('aborted', 'AbortError'))
            )
          }
        }
      })
    })
  } as any)
}

describe('a chat turn that does not get its whole answer (CW-1171)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.summary.mockReset().mockResolvedValue({})
    h.owned = true
    h.failedCompletions = 0
    h.statuses = []
  })

  it('fails with the timeout reason', async () => {
    h.model = streamingModel(false)

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow(
      'Response timed out before completion.'
    )

    expect(h.statuses.at(-1)).toMatchObject({
      status: 'FAILED',
      extra: { metadata: { timeoutReason: 'execution_timeout' } }
    })
  })

  it('is not reported as a success after another run took it over', async () => {
    h.model = streamingModel(false)
    const turn = executeChatTurn('turn-1', 'run-1')
    turn.catch(() => {})
    await vi.waitFor(() => expect(h.model.doStreamCalls).toHaveLength(1))
    h.owned = false

    await expect(turn).rejects.toThrow('Turn ownership changed during execution.')
    expect(h.statuses.map((s) => s.status)).not.toContain('COMPLETED')
  })

  it('stays completed when the limit passes after the answer', async () => {
    h.model = streamingModel(true)
    // Work that follows the completed answer takes longer than the limit.
    h.summary.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 250)))

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
    expect(h.statuses.at(-1)!.status).toBe('COMPLETED')
  })

  it('fails at once when the provider refuses the request', async () => {
    h.model = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('provider unavailable')
      }
    } as any)

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')
    expect(h.statuses.at(-1)).toMatchObject({
      status: 'FAILED',
      extra: { failureReason: 'The coach could not finish this answer. Please try again.' }
    })
  })

  it('fails when the finished answer cannot be saved', async () => {
    h.model = streamingModel(true)
    h.failedCompletions = 2

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('db down')
    expect(h.statuses.at(-1)!.status).toBe('FAILED')
  })

  it('stays completed when saving the final status works the second time', async () => {
    h.model = streamingModel(true)
    h.failedCompletions = 1

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
    expect(h.statuses.at(-1)!.status).toBe('COMPLETED')
  })
})
