import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'

const h = vi.hoisted(() => {
  process.env.CHAT_TURN_EXECUTION_TIMEOUT_MS = '150'
  process.env.CHAT_TURN_HEARTBEAT_INTERVAL_MS = '40'
  return {
    model: undefined as any,
    owned: true,
    failedCompletions: 0,
    statuses: [] as Array<{ status: string; extra: any }>,
    drafts: [] as Array<{ content: string; metadata: any }>,
    executions: [] as Array<{ status: string; toolName: string; result?: any }>,
    usage: [] as any[],
    earlyUsage: [] as any[],
    tools: {} as Record<string, any>,
    toolContext: undefined as any,
    plannedWorkout: null as any,
    toolResponses: [] as any[],
    sent: [] as any[],
    persistOps: [] as string[],
    maxSteps: 5,
    messages: undefined as any[] | undefined,
    summary: vi.fn(),
    memory: false,
    extract: vi.fn(async () => ({ candidates: [] }))
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    chatTurn: {
      count: async () => 0,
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
    plannedWorkout: {
      findFirst: async () => h.plannedWorkout,
      findUnique: async () => h.plannedWorkout
    },
    chatTurnToolExecution: { findMany: async () => h.executions },
    llmUsage: {
      create: async ({ data }: any) => h.usage.push(data),
      update: async ({ data }: any) => h.earlyUsage.push(data)
    }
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
        messages: h.messages ?? [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] }
        ]
      }),
      tryStartExecution: async () => true,
      recordEvent: async () => ({}),
      heartbeatWithTelemetry: lease,
      heartbeat: async (_id: string, status?: string) => {
        h.persistOps.push(`heartbeat:${status ?? 'lease'}`)
        return lease()
      },
      startLlmUsage: async () => ({ id: 'usage-1' }),
      createAssistantDraft: async () => ({
        id: 'draft-1',
        content: ' ',
        createdAt: new Date(),
        metadata: {}
      }),
      upsertToolResultMessage: async ({ toolResponses }: any) => {
        h.toolResponses = toolResponses
      },
      updateAssistantDraft: async ({ content, metadata }: any) => {
        h.persistOps.push(`draft:${metadata?.turnStatus ?? ''}`)
        h.drafts.push({ content, metadata })
        return { id: 'draft-1', content, createdAt: new Date(), metadata }
      },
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
  getLlmOperationSettings: async () => ({
    model: 'flash',
    modelId: 'gemini-test',
    maxSteps: h.maxSteps
  })
}))
vi.mock('../../../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiModelPreference: 'flash', aiMemoryEnabled: h.memory })
}))
vi.mock('../../../../../server/utils/ai-tools', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getToolsWithContext: (...args: any[]) => {
    h.toolContext = args.at(-1)
    return h.tools
  }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../../server/utils/services/chatContextService', () => ({
  buildAthleteContext: async () => ({ systemInstruction: 'Coach' })
}))
vi.mock('../../../../../server/utils/services/userMemoryService', () => ({
  userMemoryService: {
    composePromptMemoryBlock: async () => ({ globalBlock: '', roomBlock: '' }),
    listMemories: async () => [],
    saveMemoryCandidates: async () => []
  }
}))
vi.mock('../../../../../server/utils/chat/memory-extraction', () => ({
  extractMemoryCandidatesFromConversation: h.extract
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: async () => ({}) }))
vi.mock('../../../../../server/utils/ws-state', () => ({
  sendToUser: async (_userId: string, event: any) => void h.sent.push(event)
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: h.summary }))
vi.mock('../../../../../server/utils/chat/approval-continuation', () => ({
  denyCancelledApproval: async (_room: string, messages: any[]) => messages,
  findPendingApproval: async () => null
}))
vi.mock('../../../../../server/utils/chat/skills', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  classifyChatSkills: async () => ({
    skillIds: Object.keys(h.tools).length ? ['planning_write'] : ['general_chat'],
    confidence: 1,
    extractMemories: h.memory,
    useTools: Object.keys(h.tools).length > 0
  })
}))

const { planningTools } = await import('../../../../../server/utils/ai-tools/planning')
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

const finish = (reason: string) => ({
  type: 'finish',
  finishReason: { unified: reason, raw: reason },
  usage
})
const callTool = (toolName: string, args = {}) => [
  {
    type: 'tool-call',
    toolCallId: `call-${toolName}`,
    toolName,
    input: JSON.stringify(args)
  },
  finish('tool-calls')
]
const say = (text: string) => [
  { type: 'text-start', id: '1' },
  { type: 'text-delta', id: '1', delta: text }
]
const failure = { type: 'error', error: new Error('provider unavailable') }
const answer = (text: string) => [...say(text), { type: 'text-end', id: '1' }, finish('stop')]

/** Plays one list of parts per request. `Error` refuses the request, `'hang'` waits for the abort. */
function scriptedModel(...steps: Array<any[] | Error>) {
  let index = 0
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }: any) => {
      const step = steps[index++] ?? new Error('unexpected request')
      if (step instanceof Error) throw step
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            for (const part of step) if (part !== 'hang') controller.enqueue(part)
            if (!step.includes('hang')) return controller.close()
            abortSignal.addEventListener('abort', () =>
              controller.error(new DOMException('aborted', 'AbortError'))
            )
          }
        })
      }
    }
  } as any)
}

const addTool = (toolName: string, options: Record<string, any> = {}, status = 'COMPLETED') => {
  h.tools[toolName] = {
    description: toolName,
    inputSchema: z.object({}),
    execute: async () => {
      const result = { success: true, message: `${toolName} done.` }
      h.executions.push({ status, toolName, result })
      return result
    },
    ...options
  }
}

describe('a chat turn that stops after a tool step (CW-1173)', () => {
  const chatUsage = () => h.usage.filter((row) => row.operation === 'chat')
  const refusal = new Error('provider unavailable')

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.summary.mockReset().mockResolvedValue({})
    h.owned = true
    h.failedCompletions = 0
    h.statuses = []
    h.drafts = []
    h.executions = []
    h.usage = []
    h.earlyUsage = []
    h.tools = {}
    h.messages = undefined
    addTool('get_planned_workouts')
    addTool('update_planned_workout')
  })

  it('fails when the provider keeps failing after a read-only tool', async () => {
    h.model = scriptedModel(callTool('get_planned_workouts'), refusal, refusal)

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')

    expect(h.model.doStreamCalls).toHaveLength(3)
    expect(h.statuses.at(-1)!.status).toBe('FAILED')
    expect(h.statuses.map((s) => s.status)).not.toContain('COMPLETED')
    expect(chatUsage()).toEqual([])
  })

  it.each([
    ['create_planned_workout', 1],
    ['update_planned_workout', 0]
  ])('asks before %s when an edited message kept a created workout', async (toolName, waiting) => {
    addTool('create_planned_workout')
    h.messages = [
      {
        id: 'm1',
        role: 'user',
        parts: [{ type: 'text', text: 'Plan a ride' }],
        metadata: { keptAdditions: ['create_planned_workout'] }
      }
    ]
    h.model = scriptedModel(callTool(toolName), answer('Done.'))

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

    expect(h.executions).toHaveLength(1 - waiting)
    expect(h.drafts.at(-1)!.metadata.pendingApprovals ?? []).toHaveLength(waiting)
  })

  it('fails when the retry reaches the provider but its answer breaks after a tool step', async () => {
    h.model = scriptedModel(
      callTool('get_planned_workouts'),
      refusal,
      callTool('get_planned_workouts'),
      refusal
    )

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')

    expect(h.statuses.at(-1)!.status).toBe('FAILED')
    expect(chatUsage()).toEqual([])
    expect(h.usage.map((row) => row.errorType)).toEqual(['EMPTY_RESPONSE_RETRY', 'PROVIDER_ERROR'])
  })

  it('completes when the retry after a read-only tool gets an answer', async () => {
    h.model = scriptedModel(callTool('get_planned_workouts'), refusal, answer('Rest today.'))

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

    expect(h.statuses.at(-1)!.status).toBe('COMPLETED')
    expect(h.drafts.at(-1)!.content).toBe('Rest today.')
  })

  it('keeps partial text but marks the answer as failed', async () => {
    h.model = scriptedModel(callTool('get_planned_workouts'), [...say('Your next ride'), failure])

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')

    expect(h.model.doStreamCalls).toHaveLength(2)
    expect(h.statuses.at(-1)!.status).toBe('FAILED')
    expect(h.drafts.at(-1)).toMatchObject({
      content: 'Your next ride',
      metadata: { turnStatus: 'FAILED' }
    })
    expect(chatUsage()).toEqual([])
  })

  it.each([
    ['length', 1],
    ['content-filter', 0]
  ])('keeps the text but fails an answer cut off by %s', async (reason, counted) => {
    h.model = scriptedModel([
      ...say('Try doing three sets of'),
      { type: 'text-end', id: '1' },
      finish(reason)
    ])

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('cut off')

    expect(h.statuses.at(-1)).toMatchObject({
      status: 'FAILED',
      extra: { failureReason: expect.stringContaining('cut off') }
    })
    expect(h.drafts.at(-1)!.content).toBe('Try doing three sets of')
    // Only the answer that ran to the length limit counts against the allowance.
    expect(chatUsage().filter(({ success }) => success)).toHaveLength(counted)
    // Its tokens are recorded once, like those of a complete answer (CW-1224).
    expect(h.usage).toHaveLength(1)
  })

  it('completes when the model goes on and answers after a step with an error', async () => {
    h.model = scriptedModel([failure, ...callTool('get_planned_workouts')], answer('Rest today.'))

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
    expect(h.drafts.at(-1)!.content).toBe('Rest today.')
  })

  it.each([
    ['the provider fails', refusal],
    ['the provider fails in the middle of the text', [...say('I moved'), failure]],
    ['the time limit passes', ['hang']]
  ])('confirms a saved change when %s', async (name, lastStep) => {
    h.model = scriptedModel(callTool('update_planned_workout'), lastStep as any)

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

    expect(h.model.doStreamCalls).toHaveLength(2)
    expect(h.statuses.at(-1)).toMatchObject({
      status: 'COMPLETED',
      extra: { failureReason: null }
    })
    expect(h.drafts.at(-1)).toMatchObject({
      content:
        (name.includes('middle') ? 'I moved\n\n' : '') +
        'update_planned_workout done.\n\nThe answer stopped early, so check that everything you asked for was saved.',
      metadata: { turnStatus: 'COMPLETED', isDraft: false, failureReason: null }
    })
    expect(chatUsage()).toEqual([])
    expect(h.earlyUsage.at(-1)).toMatchObject({ errorType: 'RECOVERED_COMPLETED_MUTATION' })
  })

  it('does not count a read-only tool as a saved change on the time limit', async () => {
    h.model = scriptedModel(callTool('get_planned_workouts'), ['hang'])

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow()
    expect(h.statuses.at(-1)!.status).toBe('FAILED')
  })

  it('does not count a data sync as a saved change', async () => {
    addTool('sync_data')
    h.model = scriptedModel(callTool('sync_data'), ['hang'])

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow()
    expect(h.statuses.at(-1)!.status).toBe('FAILED')
  })

  it('does not confirm an earlier change when the last one failed', async () => {
    addTool('delete_planned_workout', {}, 'FAILED')
    h.model = scriptedModel(
      callTool('update_planned_workout'),
      callTool('delete_planned_workout'),
      refusal
    )

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow()
    expect(h.statuses.at(-1)).toMatchObject({
      status: 'FAILED',
      extra: { failureReason: expect.stringContaining('may already be saved') }
    })
  })

  it('does not count a change that waits for approval as saved', async () => {
    addTool('update_planned_workout', { needsApproval: true })
    const [call] = callTool('update_planned_workout')
    h.model = scriptedModel([call, failure])

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')

    expect(h.executions).toEqual([])
    expect(h.statuses.at(-1)!.status).toBe('FAILED')
  })

  describe('after the athlete approved a change (CW-1232)', () => {
    beforeEach(() => {
      h.messages = [
        { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Move my ride' }] },
        {
          id: 'm2',
          role: 'assistant',
          parts: [
            {
              type: 'tool-update_planned_workout',
              toolCallId: 'call-1',
              input: {},
              approval: { id: 'call-1' },
              state: 'approval-requested'
            }
          ]
        },
        {
          id: 'm3',
          role: 'tool',
          parts: [
            {
              type: 'tool-approval-response',
              toolCallId: 'call-1',
              approvalId: 'call-1',
              approved: true
            }
          ]
        }
      ]
    })
    const refuseChange = () =>
      addTool('update_planned_workout', {
        execute: async () => ({ error: 'Nothing was saved: units are missing.' })
      })

    it('confirms a saved change without asking the model', async () => {
      h.model = scriptedModel()

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
      expect(h.model.doStreamCalls).toHaveLength(0)
      expect(h.drafts.at(-1)!.content).toBe('update_planned_workout done.')
    })

    it('lets the model answer a refused change', async () => {
      refuseChange()
      h.model = scriptedModel(answer('Which unit do you mean?'))

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
      expect(JSON.stringify(h.model.doStreamCalls[0].prompt)).toContain('units are missing')
      expect(h.drafts.at(-1)!.content).toBe('Which unit do you mean?')
    })

    it('lets the model ask for approval of a corrected change', async () => {
      refuseChange()
      h.tools.update_planned_workout.needsApproval = true
      const execute = vi.spyOn(h.tools.update_planned_workout, 'execute')
      h.model = scriptedModel(callTool('update_planned_workout'))

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
      expect(execute).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(h.drafts.at(-1)!.metadata)).toContain('call-update_planned_workout')
    })

    it('tells the model about the refusal of the second change of one message', async () => {
      refuseChange()
      const [user, proposal, approval] = h.messages!
      const call = { ...proposal.parts[0], toolCallId: 'call-0', approval: { id: 'call-0' } }
      h.messages = [
        user,
        { ...proposal, parts: [call, ...proposal.parts] },
        {
          id: 'm2a',
          role: 'tool',
          parts: [
            {
              type: 'tool-result',
              toolCallId: 'call-0',
              toolName: 'update_planned_workout',
              result: { success: true }
            }
          ]
        },
        { id: 'm2b', role: 'assistant', parts: [{ type: 'text', text: 'First one saved.' }] },
        approval
      ]
      h.model = scriptedModel(answer('The second one needs a unit.'))

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
      const prompt = h.model.doStreamCalls[0].prompt
      expect(prompt.map(({ role }: any) => role).slice(-4)).toEqual([
        'assistant',
        'tool',
        'assistant',
        'tool'
      ])
      expect(JSON.stringify(prompt.at(-1))).toContain('units are missing')
      expect(JSON.stringify(prompt).match(/"tool-call","toolCallId":"call-1"/g)).toHaveLength(1)
    })

    it.each([
      ['says nothing', [[finish('stop')], [finish('stop')]]],
      ['only reads', [callTool('get_planned_workouts'), [finish('stop')], [finish('stop')]]]
    ])('shows the reason when the model %s', async (_name, steps) => {
      refuseChange()
      h.model = scriptedModel(...steps)

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
      expect(h.drafts.at(-1)!.content).toContain('units are missing')
    })

    it('keeps the reason when the provider fails', async () => {
      refuseChange()
      h.model = scriptedModel(refusal, refusal)

      await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')
      expect(h.statuses.at(-1)!.status).toBe('FAILED')
      expect(h.drafts.at(-1)!.content).toContain('units are missing')
    })
  })

  it('says that a change may be saved when it was still running', async () => {
    addTool('update_planned_workout', {}, 'STARTED')
    h.model = scriptedModel(callTool('update_planned_workout'), ['hang'])

    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow()
    expect(h.statuses.at(-1)).toMatchObject({
      status: 'FAILED',
      extra: { failureReason: expect.stringContaining('may already be saved') }
    })
  })

  it('writes nothing after another run took the turn over', async () => {
    h.model = scriptedModel(callTool('update_planned_workout'), ['hang'])
    const turn = executeChatTurn('turn-1', 'run-1')
    turn.catch(() => {})
    await vi.waitFor(() => expect(h.model.doStreamCalls).toHaveLength(2))
    h.owned = false
    const draftCount = h.drafts.length

    await expect(turn).rejects.toThrow()
    expect(h.drafts).toHaveLength(draftCount)
    expect(h.statuses.map((s) => s.status)).not.toContain('COMPLETED')
  })
})

describe('the answer of a chat turn with several steps (CW-1270)', () => {
  const sentDeltas = () => h.sent.filter(({ type }) => type === 'chat_assistant_text_delta')
  const sentMessages = () => h.sent.filter(({ type }) => type === 'chat_message_upsert')

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.summary.mockReset().mockResolvedValue({})
    h.owned = true
    h.failedCompletions = 0
    h.statuses = []
    h.drafts = []
    h.executions = []
    h.usage = []
    h.sent = []
    h.persistOps = []
    h.toolResponses = []
    h.maxSteps = 5
    h.tools = {}
    addTool('get_planned_workouts')
  })

  it('keeps the text that came before a tool call', async () => {
    h.model = scriptedModel(
      [
        ...say('Ride easy today.'),
        { type: 'text-end', id: '1' },
        ...callTool('get_planned_workouts')
      ],
      answer('Tomorrow is harder.')
    )

    await executeChatTurn('turn-1', 'run-1')

    const text = 'Ride easy today.\n\nTomorrow is harder.'
    expect(h.drafts.at(-1)!.content).toBe(text)
    expect(sentMessages().at(-1).message.content).toBe(text)
    expect(
      sentDeltas()
        .map(({ textDelta }) => textDelta)
        .join('')
    ).toBe(text)
    expect(sentDeltas().at(-1)).toMatchObject({ textLength: text.length, runId: 'run-1' })
  })

  it('keeps the whole answer when the last step says nothing', async () => {
    h.model = scriptedModel(
      [...say('Rest today.'), { type: 'text-end', id: '1' }, ...callTool('get_planned_workouts')],
      [finish('stop')]
    )

    await executeChatTurn('turn-1', 'run-1')

    expect(h.drafts.at(-1)!.content).toBe('Rest today.')
  })

  it('sends the finished message with its tool calls and saves each result once', async () => {
    h.model = scriptedModel(callTool('get_planned_workouts'), answer('Rest today.'))

    await executeChatTurn('turn-1', 'run-1')

    expect(sentMessages().at(-1).message.metadata).toMatchObject({
      isDraft: false,
      toolCalls: [{ name: 'get_planned_workouts' }]
    })
    expect(h.toolResponses).toHaveLength(1)
  })

  it.each([
    ['throws', { execute: async () => Promise.reject(new Error('column "x" does not exist')) }, {}],
    [
      'gets input it cannot use',
      { inputSchema: z.object({ id: z.string() }) },
      { invalid_input: expect.stringMatching(/^id: .*expected string/) }
    ]
  ])('asks for no approval when a tool %s', async (_name, options, reason) => {
    addTool('get_planned_workouts', options)
    h.model = scriptedModel(callTool('get_planned_workouts'), answer('I could not check.'))

    await executeChatTurn('turn-1', 'run-1')

    const { metadata } = h.drafts.at(-1)!
    expect(metadata.pendingApprovals).toBeUndefined()
    expect(metadata.toolCalls[0].response).toEqual({
      success: false,
      error: 'This step could not be completed.',
      ...reason
    })
  })

  describe('a move that leaves out the current start time', () => {
    const args = { workout_id: 'w1', date: '2027-01-08', current_date: '2027-01-06' }
    const execute = vi.fn(async () => ({ success: true, message: 'Moved.' }))
    beforeEach(() => {
      execute.mockClear()
      const { inputSchema } = planningTools('user-1', 'UTC', {} as any).update_planned_workout
      addTool('update_planned_workout', { inputSchema, execute })
      h.model = scriptedModel(callTool('update_planned_workout', args), answer('Done.'))
    })

    it('runs when the workout has none', async () => {
      h.plannedWorkout = { userId: 'user-1', date: new Date('2027-01-06'), startTime: null }

      await executeChatTurn('turn-1', 'run-1')

      expect(execute).toHaveBeenCalledWith({ ...args, current_time_of_day: '' }, expect.anything())
    })

    it.each([
      ['it has one', { date: new Date('2027-01-06'), startTime: '08:00' }],
      ['it is on another day', { date: new Date('2027-01-07'), startTime: null }]
    ])('tells the model what is missing when %s', async (_case, workout) => {
      h.plannedWorkout = { userId: 'user-1', ...workout }

      await executeChatTurn('turn-1', 'run-1')

      expect(execute).not.toHaveBeenCalled()
      expect(JSON.stringify(h.model.doStreamCalls[1].prompt)).toContain('needs current_date')
      const { response } = h.drafts.at(-1)!.metadata.toolCalls[0]
      expect(response.error).toBe('This step could not be completed.')
      expect(response.invalid_input).toContain('needs current_date and current_time_of_day')
      expect(response.invalid_input).not.toContain('2027-01-08')
    })
  })

  it('tells the tools when the answered message was sent', async () => {
    const message = (id: string, role: string, extra: object) => ({
      id,
      role,
      parts: [{ type: 'text', text: id }],
      ...extra
    })
    h.messages = [
      message('m1', 'user', { createdAt: '2026-12-20T10:00:00Z' }),
      message('m2', 'assistant', { createdAt: '2026-12-20T10:01:00Z' }),
      message('m3', 'user', {
        createdAt: '2026-12-29T07:00:00Z',
        metadata: { sentAt: '2026-12-28T22:50:00Z' }
      })
    ]
    h.model = scriptedModel(answer('Done.'))

    await executeChatTurn('turn-1', 'run-1')

    expect(h.toolContext.messageSentAt).toEqual(new Date('2026-12-28T22:50:00Z'))
  })

  it('dates what it remembers by the message, not by a later retry', async () => {
    h.memory = true
    onTestFinished(() => void (h.memory = false))
    h.messages = [
      {
        id: 'm1',
        role: 'user',
        parts: [{ type: 'text', text: 'I prefer mornings' }],
        metadata: { sentAt: '2026-12-21T07:00:00Z' }
      }
    ]
    h.model = scriptedModel(answer('Noted.'))

    await executeChatTurn('turn-1', 'run-1')

    expect(h.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({ createdAt: new Date('2026-12-21T07:00:00Z') })
        ])
      })
    )
  })

  it('asks for approval of a call that waits for it', async () => {
    addTool('update_planned_workout', { needsApproval: true })
    h.model = scriptedModel(callTool('update_planned_workout'))

    await executeChatTurn('turn-1', 'run-1')

    expect(h.drafts.at(-1)!.metadata.pendingApprovals).toMatchObject([
      { toolCallId: 'call-update_planned_workout', toolName: 'update_planned_workout' }
    ])
    expect(sentMessages().at(-1).message.parts[0].state).toBe('approval-requested')
  })

  it('answers without tools after the last allowed step', async () => {
    h.maxSteps = 1
    h.model = scriptedModel(callTool('get_planned_workouts'), answer('Rest today.'))

    await executeChatTurn('turn-1', 'run-1')

    expect(h.model.doStreamCalls.map(({ toolChoice }: any) => toolChoice.type)).toEqual([
      'auto',
      'none'
    ])
    expect(h.drafts.at(-1)!.content).toBe('Rest today.')
  })

  describe('when the model calls a tool after the last allowed step (CW-1604)', () => {
    beforeEach(() => {
      h.maxSteps = 1
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      onTestFinished(() => void (h.maxSteps = 5))
    })
    const read = callTool('get_planned_workouts')

    it('asks once more for the answer only and keeps the text before it', async () => {
      h.model = scriptedModel(
        [...say('Let me check.'), { type: 'text-end', id: '1' }, ...read],
        read,
        answer('Rest today.')
      )

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

      const calls = h.model.doStreamCalls
      expect(calls.map(({ toolChoice }: any) => toolChoice.type)).toEqual(['auto', 'none', 'none'])
      expect(calls[2].prompt).toEqual(calls[1].prompt)
      expect(JSON.stringify(calls[2].prompt)).toContain('get_planned_workouts done.')
      expect(h.executions).toHaveLength(1)
      expect(h.statuses.at(-1)!.status).toBe('COMPLETED')
      expect(h.drafts.at(-1)!.content).toBe('Let me check.\n\nRest today.')
    })

    it('answers with what the tools returned when it happens again', async () => {
      h.model = scriptedModel(read, read, read)

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

      expect(h.executions).toHaveLength(1)
      expect(h.drafts.at(-1)!.content).toBe('get_planned_workouts done.')
    })

    it('takes a whole answer in front of the call as the answer', async () => {
      const text = 'Rest today, because your fatigue is high. '.repeat(6).trim()
      h.model = scriptedModel(read, [...say(text), { type: 'text-end', id: '1' }, ...read])

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

      expect(h.model.doStreamCalls).toHaveLength(2)
      expect(h.drafts.at(-1)!.content).toBe(text)
    })

    it('says that the answer stopped early after a saved change', async () => {
      addTool('update_planned_workout')
      const change = callTool('update_planned_workout')
      h.model = scriptedModel([...say('I will move both.'), ...change], change)

      await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

      expect(h.model.doStreamCalls).toHaveLength(2)
      expect(h.executions).toHaveLength(1)
      expect(h.statuses.at(-1)!.status).toBe('COMPLETED')
      expect(h.drafts.at(-1)!.content).toBe(
        'I will move both.\n\nupdate_planned_workout done.\n\nThe answer stopped early, so check that everything you asked for was saved.'
      )
    })

    it('does not answer with what it read when a change failed', async () => {
      h.maxSteps = 2
      addTool('update_planned_workout', { execute: async () => ({ error: 'Not found' }) })
      const change = callTool('update_planned_workout')
      h.model = scriptedModel(read, change, change, change)

      await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('tool choice was none')
      expect(h.statuses.at(-1)!.status).toBe('FAILED')
    })

    it('fails when the tools returned nothing to answer with', async () => {
      addTool('get_planned_workouts', { execute: async () => ({ error: 'Not found' }) })
      h.model = scriptedModel(read, read, read)

      await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('tool choice was none')
      expect(h.statuses.at(-1)!.status).toBe('FAILED')
    })
  })

  it('may take longer than the limit while the answer keeps coming', async () => {
    const pause = { execute: () => new Promise((done) => setTimeout(() => done({ ok: true }), 90)) }
    addTool('get_planned_workouts', pause)
    h.model = scriptedModel(
      callTool('get_planned_workouts'),
      callTool('get_planned_workouts'),
      answer('Rest today.')
    )

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })
  })

  it('coalesces rapid text deltas within 50 ms without losing the last chunk and persists draft for reconnects (Finding 18)', async () => {
    const pieces = ['One ', 'two ', 'three ', 'four ', 'five.']
    h.model = scriptedModel([
      { type: 'text-start', id: '1' },
      ...pieces.map((delta) => ({ type: 'text-delta', id: '1', delta })),
      { type: 'text-end', id: '1' },
      finish('stop')
    ])

    await executeChatTurn('turn-1', 'run-1')

    const deltas = sentDeltas()
    // First chunk flushes immediately for 0 ms TTFT; the remaining rapid chunks coalesce into 1 flush before onEnd.
    expect(deltas.length).toBeLessThan(pieces.length)
    expect(deltas.map((d) => d.textDelta).join('')).toBe('One two three four five.')
    expect(deltas.at(-1)!.textLength).toBe('One two three four five.'.length)
    // DB draft holds the full text so reconnecting mid-answer or at completion sees it.
    expect(h.drafts.at(-1)!.content).toBe('One two three four five.')
  })

  it('flushes pending deltas before every 250 ms draft broadcast so an append-only client never sees doubled text', async () => {
    const pieces = [
      { delayMs: 0, text: 'Alpha ' },
      { delayMs: 10, text: 'beta ' },
      { delayMs: 120, text: 'gamma ' },
      { delayMs: 130, text: 'delta ' },
      { delayMs: 10, text: 'epsilon.' }
    ]
    const expectedFull = pieces.map((p) => p.text).join('')

    h.model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          async start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            controller.enqueue({ type: 'text-start', id: '1' })
            for (const piece of pieces) {
              if (piece.delayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, piece.delayMs))
              }
              controller.enqueue({ type: 'text-delta', id: '1', delta: piece.text })
            }
            controller.enqueue({ type: 'text-end', id: '1' })
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage
            })
            controller.close()
          }
        })
      })
    } as any)

    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

    // Simulate a client that ignores textLength: appends every delta and replaces on draft upsert.
    let clientText = ''
    let streamingUpserts = 0
    for (const event of h.sent) {
      if (event.type === 'chat_assistant_text_delta') {
        clientText += event.textDelta
      } else if (event.type === 'chat_message_upsert') {
        const text = event.message.content === ' ' ? '' : event.message.content
        if (event.message.metadata?.turnStatus === 'STREAMING') streamingUpserts++
        clientText = text
      } else {
        continue
      }
      expect(expectedFull.startsWith(clientText)).toBe(true)
    }

    expect(streamingUpserts).toBeGreaterThanOrEqual(2)
    expect(clientText).toBe(expectedFull)
  })

  it('persists terminal statuses in lease -> draft -> status order so crashes never mark partial text finished', async () => {
    h.model = scriptedModel(answer('Done cleanly.'))
    await expect(executeChatTurn('turn-1', 'run-1')).resolves.toMatchObject({ success: true })

    expect(h.persistOps.slice(-3)).toEqual([
      'heartbeat:lease',
      'draft:COMPLETED',
      'heartbeat:COMPLETED'
    ])

    // Same ordering for FAILED terminal persistence.
    h.persistOps = []
    h.model = scriptedModel([...say('Partial answer'), failure])
    await expect(executeChatTurn('turn-1', 'run-1')).rejects.toThrow('provider unavailable')

    expect(h.persistOps.slice(-3)).toEqual(['heartbeat:lease', 'draft:FAILED', 'heartbeat:FAILED'])
  })
})
