import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { dispatchTaskMock, prismaMock, streamTextMock, executeToolMock } = vi.hoisted(() => ({
  dispatchTaskMock: vi.fn(),
  prismaMock: {
    chatTurn: { count: async () => 0, findUnique: vi.fn(), updateMany: vi.fn() },
    chatMessage: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
    llmUsage: { create: vi.fn(), update: vi.fn() },
    $queryRaw: vi.fn(async () => [])
  },
  streamTextMock: vi.fn(),
  executeToolMock: vi.fn()
}))

vi.mock('../db', () => ({ prisma: prismaMock }))
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: streamTextMock
}))
vi.mock('../ai-tools', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ai-tools')>()),
  getToolsWithContext: () => ({ delete_planned_workout: { execute: executeToolMock } })
}))
vi.mock('../ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiRequireToolApproval: true, aiMemoryEnabled: false })
}))
vi.mock('../ai-operation-settings', () => ({
  getLlmOperationSettings: async () => ({ model: 'flash', modelId: 'gemini-test' }),
  getSmallJobModelId: async () => 'gemini-test'
}))
vi.mock('../date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../ws-state', () => ({ sendToUser: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../services/chatContextService', () => ({
  buildAthleteContext: async () => ({ systemInstruction: 'Base' })
}))
vi.mock('../services/userMemoryService', () => ({
  userMemoryService: { composePromptMemoryBlock: async () => ({ globalBlock: '', roomBlock: '' }) }
}))

vi.mock('../task-dispatcher', () => ({
  dispatchTask: dispatchTaskMock
}))

const approvalPins = await import('./approval-pins')
const {
  buildApprovedContinuationConfirmation,
  buildEmptyResponseFallbackFromToolResults,
  buildReadRepairSystemInstruction,
  getHardcodedChatProviderOptions,
  buildWriteRepairSystemInstruction,
  buildTurnExecutionSkillConfig,
  executeChatTurn,
  findApprovedToolContinuation,
  hasSuccessfulMutatingToolResult,
  normalizeMessagesForSdk,
  scheduleChatRoomSummaryIfNeeded,
  shouldScheduleChatRoomSummary,
  shouldUseReadRepairPrompt,
  shouldUseWriteRepairPrompt,
  shouldRetryEmptyToolResponse,
  stripAssistantToolOutputsWhenCanonicalToolMessagesExist
} = await import('./turn-executor')
const { chatAnswerLocale } = await import('./answer-texts')
const { chatTurnService } = await import('../services/chatTurnService')
const { sendToUser } = await import('../ws-state')
const { checkQuota } = await import('../quotas/engine')

beforeEach(() => {
  dispatchTaskMock.mockReset()
  dispatchTaskMock.mockResolvedValue({ id: 'run_123' })
})

describe('findApprovedToolContinuation signature passthrough', () => {
  it('carries the raw tool call so the thought signature survives the continuation', () => {
    const continuation = findApprovedToolContinuation([
      {
        id: 'assistant-1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-log_meal',
            toolCallId: 'call_1',
            state: 'approval-requested',
            input: { meal: 'oats' },
            approval: { id: 'call_1' },
            toolCall: {
              type: 'tool-call',
              toolCallId: 'call_1',
              toolName: 'log_meal',
              input: { meal: 'oats' },
              providerMetadata: { google: { thoughtSignature: 'signed-part' } }
            }
          }
        ]
      },
      {
        id: 'tool-1',
        role: 'tool',
        parts: [{ type: 'tool-approval-response', toolCallId: 'call_1', approved: true }]
      }
    ])

    expect(continuation).toMatchObject({ toolCallId: 'call_1', toolName: 'log_meal' })
    expect(continuation!.rawToolCall.providerMetadata.google.thoughtSignature).toBe('signed-part')
  })
})

describe('stripAssistantToolOutputsWhenCanonicalToolMessagesExist', () => {
  const assistantWithOutput = () => [
    {
      id: 'assistant-1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-get_recent_workouts',
          toolCallId: 'call_1',
          state: 'output-available',
          input: { days: 7 },
          output: { workouts: [] }
        },
        { type: 'text', text: 'Here you go' }
      ]
    },
    {
      id: 'tool-1',
      role: 'tool',
      parts: [
        {
          type: 'tool-result',
          toolCallId: 'call_1',
          toolName: 'get_recent_workouts',
          result: { workouts: [] }
        }
      ]
    }
  ]

  it('keeps the tool call and drops only the duplicated output', () => {
    const [assistant] =
      stripAssistantToolOutputsWhenCanonicalToolMessagesExist(assistantWithOutput())
    const toolPart = assistant.parts.find((part: any) => part.type.startsWith('tool-'))

    expect(toolPart).toBeDefined()
    expect(toolPart.toolCallId).toBe('call_1')
    expect(toolPart.input).toEqual({ days: 7 })
    expect(toolPart.state).toBe('input-available')
    expect(toolPart).not.toHaveProperty('output')
    expect(assistant.parts).toHaveLength(2)
  })

  it('leaves tool parts untouched when no canonical tool message covers them', () => {
    const messages = assistantWithOutput()
    messages.pop()

    const [assistant] = stripAssistantToolOutputsWhenCanonicalToolMessagesExist(messages)
    const toolPart = assistant.parts.find((part: any) => part.type.startsWith('tool-'))

    expect(toolPart.state).toBe('output-available')
    expect(toolPart.output).toEqual({ workouts: [] })
  })

  it('leaves approval-requested tool parts untouched', () => {
    const [assistant] = stripAssistantToolOutputsWhenCanonicalToolMessagesExist([
      {
        id: 'assistant-1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-log_meal',
            toolCallId: 'call_1',
            state: 'approval-requested',
            input: { meal: 'oats' },
            approval: { id: 'call_1' }
          }
        ]
      },
      {
        id: 'tool-1',
        role: 'tool',
        parts: [{ type: 'tool-approval-response', toolCallId: 'call_1', approved: true }]
      }
    ])

    expect(assistant.parts[0].state).toBe('approval-requested')
  })

  it('keeps prior tool calls and results in the model history', async () => {
    const { expandStoredChatMessages } = await import('./history')
    const { transformHistoryToCoreMessages } = await import('../ai-history')
    const { normalizeCoreMessagesForGemini } = await import('./core-message-normalizer')

    const createdAt = new Date('2026-07-27T07:00:00Z')
    const stored = [
      {
        id: 'm1',
        senderId: 'user-1',
        content: 'how did I train?',
        files: [],
        metadata: {},
        createdAt,
        updatedAt: createdAt
      },
      {
        id: 'm2',
        senderId: 'ai_agent',
        content: 'Here you go',
        files: [],
        createdAt,
        updatedAt: createdAt,
        turn: { id: 't2', status: 'COMPLETED', metadata: {} },
        metadata: {
          toolCalls: [
            {
              toolCallId: 'call_1',
              name: 'get_recent_workouts',
              args: { days: 7 },
              response: { workouts: [{ type: 'Ride' }] }
            }
          ]
        }
      },
      {
        id: 'm3',
        senderId: 'system_tool',
        content: '',
        files: [],
        createdAt,
        updatedAt: createdAt,
        metadata: {
          toolResponse: [
            {
              type: 'tool-result',
              toolCallId: 'call_1',
              toolName: 'get_recent_workouts',
              result: { workouts: [{ type: 'Ride' }] }
            }
          ]
        }
      },
      {
        id: 'm4',
        senderId: 'user-1',
        content: 'and my sleep?',
        files: [],
        metadata: {},
        createdAt,
        updatedAt: createdAt
      }
    ]

    const stripped = stripAssistantToolOutputsWhenCanonicalToolMessagesExist(
      normalizeMessagesForSdk(expandStoredChatMessages(stored))
    )
    const modelMessages = normalizeCoreMessagesForGemini(
      await transformHistoryToCoreMessages(stripped)
    )

    expect(modelMessages.map((message: any) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'user'
    ])

    const toolCalls = modelMessages[1].content.filter((part: any) => part.type === 'tool-call')
    expect(toolCalls).toHaveLength(1)
    expect(toolCalls[0]).toMatchObject({
      toolCallId: 'call_1',
      toolName: 'get_recent_workouts',
      input: { days: 7 }
    })

    expect(modelMessages[2].content).toEqual([
      {
        type: 'tool-result',
        toolCallId: 'call_1',
        toolName: 'get_recent_workouts',
        output: { type: 'json', value: { workouts: [{ type: 'Ride' }] } }
      }
    ])
  })
})

describe('normalizeMessagesForSdk', () => {
  it('preserves tool approval response messages while marking the assistant call approved', () => {
    const messages = [
      {
        id: 'assistant-1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-ticket_create',
            toolCallId: 'call_123',
            state: 'approval-requested',
            input: { title: 'foo', description: 'test' },
            approval: { id: 'call_123' }
          }
        ]
      },
      {
        id: 'tool-1',
        role: 'tool',
        parts: [
          {
            type: 'tool-approval-response',
            approvalId: 'call_123',
            toolCallId: 'call_123',
            approved: true,
            reason: 'User confirmed action.'
          }
        ]
      }
    ]

    const result = normalizeMessagesForSdk(messages)

    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({
      role: 'assistant',
      parts: [
        expect.objectContaining({
          toolCallId: 'call_123',
          state: 'approval-responded',
          approval: expect.objectContaining({
            id: 'call_123',
            approved: true,
            reason: 'User confirmed action.'
          })
        })
      ]
    })
    expect(result[1]).toMatchObject({
      role: 'tool',
      parts: [
        expect.objectContaining({
          type: 'tool-approval-response',
          approvalId: 'call_123',
          toolCallId: 'call_123'
        })
      ]
    })
  })
})

describe('buildTurnExecutionSkillConfig', () => {
  it('scopes tools and prompt fragments to the selected skills', async () => {
    const result = await buildTurnExecutionSkillConfig({
      allTools: {
        ticket_create: { needsApproval: async () => true },
        ticket_get: { needsApproval: false },
        get_planned_workouts: { needsApproval: false }
      },
      baseSystemInstruction: 'Base instruction',
      skillSelection: {
        skillIds: ['support'],
        confidence: 0.95,
        useTools: true
      },
      aiRequireToolApproval: true
    })

    expect(result.selectedToolNames).toEqual(['ticket_create', 'ticket_get'])
    expect(result.tools).toMatchObject({
      ticket_create: {},
      ticket_get: {}
    })
    expect(result.tools).not.toHaveProperty('get_planned_workouts')
    expect(result.systemInstruction).toContain('## Support Skill')
    expect(result.systemInstruction).toContain('## Active Approval Rules')
    expect(result.systemInstruction).toContain('`ticket_create`')
  })

  it('keeps the fallback skill tool-free', async () => {
    const result = await buildTurnExecutionSkillConfig({
      allTools: {
        ticket_create: {},
        get_planned_workouts: {}
      },
      baseSystemInstruction: 'Base instruction',
      skillSelection: {
        skillIds: ['general_chat'],
        confidence: 0.2,
        useTools: false,
        usedFallback: true,
        source: 'fallback'
      }
    })

    expect(result.selectedToolNames).toEqual([])
    expect(result.tools).toEqual({})
    expect(result.systemInstruction).toContain('## General Chat Skill')
    expect(result.systemInstruction).not.toContain('Use planning read tools')
  })
})

describe('findApprovedToolContinuation', () => {
  it('finds the approved tool call from the latest tool approval response', () => {
    const result = findApprovedToolContinuation([
      {
        role: 'assistant',
        parts: [
          {
            type: 'tool-create_planned_workout',
            toolCallId: 'call_1',
            input: { date: '2026-03-11' },
            approval: { id: 'call_1' },
            state: 'approval-requested'
          }
        ]
      },
      {
        role: 'tool',
        parts: [
          {
            type: 'tool-approval-response',
            toolCallId: 'call_1',
            approvalId: 'call_1',
            approved: true,
            reason: 'User confirmed action.'
          }
        ]
      }
    ])

    expect(result).toEqual({
      toolCallId: 'call_1',
      toolName: 'create_planned_workout',
      args: { date: '2026-03-11' }
    })
  })
})

describe('buildApprovedContinuationConfirmation', () => {
  it('uses the tool message and totals for a local confirmation', () => {
    const result = buildApprovedContinuationConfirmation('patch_nutrition_items', {
      message: 'Successfully updated 3 item(s) in lunch.',
      totals: {
        calories: 2813,
        carbs: 393,
        protein: 125,
        fat: 77,
        water_ml: 2150
      }
    })

    expect(result).toContain('Successfully updated 3 item(s) in lunch.')
    expect(result).toContain('2813 kcal')
    expect(result).toContain('393g carbs')
    expect(result).toContain('125g protein')
    expect(result).toContain('77g fat')
    expect(result).toContain('2150ml water')
  })

  it('keeps the warning of a saved change', () => {
    expect(
      buildApprovedContinuationConfirmation('update_sport_settings', {
        success: true,
        message: 'Sport profile updated.',
        warning: 'The power zones did NOT follow the new threshold.'
      })
    ).toBe('Sport profile updated.\n\nThe power zones did NOT follow the new threshold.')
  })

  it('never confirms a failed result', () => {
    expect(
      buildApprovedContinuationConfirmation('update_workout_notes', { error: 'Workout not found' })
    ).toBe("I couldn't complete update workout notes: Workout not found")
    expect(
      buildApprovedContinuationConfirmation('create_template', {
        success: false,
        message: 'Template has unresolved target units.'
      })
    ).toContain('Template has unresolved target units.')
  })

  it('falls back to a generic completion message', () => {
    expect(buildApprovedContinuationConfirmation('patch_nutrition_items', {})).toBe(
      'Completed patch nutrition items.'
    )
  })
})

describe('fixed answers in the language of the athlete', () => {
  it.each([
    [{ language: 'German', uiLanguage: 'en' }, 'de'],
    [{ language: 'English', uiLanguage: 'hu' }, 'hu'],
    [{ language: 'English', uiLanguage: 'en' }, 'en'],
    [null, 'en']
  ])('answers %j in %s', (user, locale) => {
    expect(chatAnswerLocale(user)).toBe(locale)
  })

  it('confirms a change without the English text of the tool', () => {
    expect(
      buildApprovedContinuationConfirmation(
        'update_wellness_event',
        { message: 'Successfully updated wellness event.' },
        'de'
      )
    ).toBe('Erledigt: Wellness-Ereignis aktualisieren.')
  })

  it('keeps names, values and the warning', () => {
    const text = buildApprovedContinuationConfirmation(
      'delete_nutrition_item',
      { message: 'Removed.', totals: { calories: 1200, carbs: 150, protein: 60, fat: 40 } },
      'de',
      { item_name: 'Apfel' }
    )
    expect(text).toContain('(Apfel)')
    expect(text).toContain('1200 kcal, 150 g Kohlenhydrate')
    expect(
      buildApprovedContinuationConfirmation(
        'update_sport_settings',
        { success: true, zones_not_moved: ['power'], warning: 'The power zones did NOT follow.' },
        'de'
      )
    ).toContain('Einige Zonen')
  })

  it('says what is missing from an incomplete change', () => {
    const confirm = (toolName: string, result: object, args?: object) =>
      buildApprovedContinuationConfirmation(toolName, { success: true, ...result }, 'de', args)
    const failed = 'Planned workout created, but structure generation failed to start.'
    expect(
      confirm('create_planned_workout', { structure_error: 'x', message: failed }, { title: 'Z2' })
    ).toMatch(/^Erledigt: .+\(Z2\)\.\n\nPlanned workout created, but/)
    const exists = { outcome: 'already_exists', message: 'Planned workout already exists.' }
    expect(confirm('create_planned_workout', exists)).toBe('Planned workout already exists.')
    const kept = { remaining_items: [{ id: 'w' }], message: 'Cleared the snacks. Kept: Water (w).' }
    expect(confirm('delete_nutrition_item', kept, { meal_type: 'snacks' })).toContain('Water (w)')
    expect(
      confirm('delete_nutrition_item', kept, { meal_type: 'snacks', item_id: 'a' })
    ).not.toContain('Kept')
  })

  it('never confirms a refused change or a job that only started', () => {
    expect(
      buildApprovedContinuationConfirmation(
        'update_workout_notes',
        { error: 'Workout not found' },
        'de'
      )
    ).toMatch(/^Das hat nicht geklappt: .+ nicht gefunden\.?$/)
    expect(
      buildApprovedContinuationConfirmation('generate_report', { message: 'Started.' }, 'de')
    ).toMatch(/^Gestartet: /)
  })
})

describe('write repair prompt helpers', () => {
  it('hardcodes chat thinking settings for flash and pro tiers', () => {
    expect(getHardcodedChatProviderOptions('flash', 'gemini-2.5-flash')).toEqual({
      google: {
        thinkingConfig: {
          thinkingLevel: 'low',
          includeThoughts: true
        }
      }
    })

    expect(getHardcodedChatProviderOptions('pro', 'gemini-3-pro-preview')).toEqual({
      google: {
        thinkingConfig: {
          thinkingLevel: 'high',
          includeThoughts: true
        }
      }
    })
  })

  it('uses the stricter retry prompt for tool-enabled write skills', () => {
    expect(
      shouldUseWriteRepairPrompt({
        skillIds: ['planning_write'],
        confidence: 1,
        useTools: true
      } as any)
    ).toBe(true)

    expect(
      shouldUseWriteRepairPrompt({
        skillIds: ['planning_read'],
        confidence: 1,
        useTools: true
      } as any)
    ).toBe(false)
  })

  it('uses the read repair prompt for tool-enabled read skills', () => {
    expect(
      shouldUseReadRepairPrompt({
        skillIds: ['planning_read'],
        confidence: 1,
        useTools: true
      } as any)
    ).toBe(true)

    expect(
      shouldUseReadRepairPrompt({
        skillIds: ['planning_write'],
        confidence: 1,
        useTools: true
      } as any)
    ).toBe(false)
  })

  it('adds strict tool-or-clarify repair instructions', () => {
    const result = buildWriteRepairSystemInstruction('BASE')

    expect(result).toContain('Empty-Response Repair Rules')
    expect(result).toContain('Emit the relevant tool call now')
    expect(result).toContain('Ask exactly one blocking clarification question')
    expect(result).toContain('Do not answer with general prose')
  })

  it('adds read-turn repair instructions that require textual answers', () => {
    const result = buildReadRepairSystemInstruction('BASE')

    expect(result).toContain('Empty-Response Repair Rules')
    expect(result).toContain('tool-enabled read turn')
    expect(result).toContain('MUST produce a clear textual answer')
    expect(result).toContain('Do not end the turn with only tool calls')
    expect(result).toContain('prose coaching reply')
    expect(result).toContain('get_workout_analysis')
  })

  it('synthesizes a planned-workout fallback from successful tool results', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_planned_workout_details',
        result: {
          success: true,
          title: 'Course à pied - Endurance',
          type: 'Run',
          date: '2026-07-17',
          duration_minutes: 60,
          tss: 64,
          description: "Sortie d'endurance fondamentale."
        }
      },
      {
        toolName: 'get_planned_workout_structure',
        result: {
          success: true,
          structured_workout: {
            steps: [
              {
                name: 'Échauffement progressif',
                durationSeconds: 600,
                targetSplit: 'Stay easy in Z1.'
              },
              {
                name: 'Endurance Fondamentale',
                durationSeconds: 2700,
                targetSplit: 'Hold Z2 endurance.'
              }
            ]
          }
        }
      }
    ])

    expect(result).toContain('Course à pied - Endurance')
    expect(result).toContain('Duration: 60 min')
    expect(result).toContain('Échauffement progressif (10 min)')
    expect(result).toContain('Hold Z2 endurance.')
  })

  it('keeps the seconds of short steps in the planned-workout fallback', () => {
    const steps = [
      { name: 'Fast', durationSeconds: 90 },
      { name: 'Rest', durationSeconds: 20 },
      { name: 'Easy', durationSeconds: 600 }
    ]
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_planned_workout_structure',
        result: { success: true, title: 'Swim', structured_workout: { steps } }
      }
    ])
    expect(result).toContain('- Fast (1:30)')
    expect(result).toContain('- Rest (0:20)')
    expect(result).toContain('- Easy (10 min)')
  })

  it.each([
    [50, 8],
    [5, 5]
  ])('names all matches of a workout list cut to %i results', (returned, shown) => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'search_workouts',
        result: {
          total: 63,
          has_more: true,
          workouts: Array.from({ length: returned }, (_, i) => ({ title: `Ride ${i}` }))
        }
      }
    ])

    expect(result).toContain(`Showing ${shown} of 63 workouts`)
  })

  it('synthesizes a workout-analysis fallback from successful structured results', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_workout_analysis',
        result: {
          id: '5835e6e9-39b0-48da-a33d-ae7206408c63',
          title: 'Afternoon Ride',
          date: '2026-07-18',
          overallScore: 6,
          effortScore: 9,
          pacingScore: 5,
          aiAnalysisJson: {
            executive_summary: 'A strong effort with a significant late-session fade.',
            strengths: ['High peak power'],
            weaknesses: ['Power declined late in the ride'],
            recommendations: [
              {
                title: 'Start more conservatively',
                description: 'Reduce the opening interval targets by 5-7%.'
              }
            ]
          }
        }
      }
    ])

    expect(result).toContain('## Afternoon Ride')
    expect(result).toContain('A strong effort with a significant late-session fade.')
    expect(result).toContain('Overall: 6/10')
    expect(result).toContain('Effort: 9/10')
    expect(result).toContain('High peak power')
    expect(result).toContain('Start more conservatively')
    expect(result).not.toContain('response issue')
  })

  it('withholds the scores of an outdated analysis, also after a failed new attempt', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_workout_analysis',
        result: {
          title: 'Afternoon Ride',
          aiAnalysisStatus: 'FAILED',
          overallScore: null,
          aiAnalysisJson: { executive_summary: 'A strong effort.', scores: { overall: 6 } }
        }
      }
    ])

    expect(result).toContain('A strong effort.')
    expect(result).toContain('describes the old values')
    expect(result).not.toContain('Overall')
  })

  it('uses legacy workout-analysis markdown when structured analysis is unavailable', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_workout_analysis',
        result: {
          title: 'Morning Run',
          date: '2026-07-19',
          aiAnalysis: '# Analysis\n\nWell-paced aerobic session.'
        }
      }
    ])

    expect(result).toContain('## Morning Run')
    expect(result).toContain('Well-paced aerobic session.')
  })

  it('explains missing workout analysis instead of returning null', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_workout_analysis',
        result: {
          title: 'VO2Max Sharpener',
          date: '2026-07-23',
          aiAnalysisStatus: 'NOT_STARTED',
          aiAnalysisJson: null,
          aiAnalysis: null
        }
      }
    ])

    expect(result).toContain('VO2Max Sharpener')
    expect(result).toContain('not available yet')
    expect(result).toContain('raw session metrics')
  })

  it('explains in-progress workout analysis', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_workout_analysis',
        result: {
          title: 'Afternoon Ride',
          date: '2026-07-22',
          aiAnalysisStatus: 'PENDING'
        }
      }
    ])

    expect(result).toContain('still generating')
  })

  it('builds a concise fallback for completed workout details', () => {
    const result = buildEmptyResponseFallbackFromToolResults([
      {
        toolName: 'get_workout_details',
        result: {
          title: 'Evening Ride',
          date: '2026-07-19',
          type: 'Ride',
          durationSec: 5400,
          tss: 82,
          intensity: 0.78,
          rpe: 7,
          notes: 'Steady endurance work with a strong finish.'
        }
      }
    ])

    expect(result).toContain('## Evening Ride')
    expect(result).toContain('90 min')
    expect(result).toContain('TSS: 82')
    expect(result).toContain('Steady endurance work')
  })

  it('confirms a successful mutation and prevents an empty-response model retry', () => {
    const completedWrite = [
      {
        toolName: 'record_wellness_event',
        args: { category: 'FATIGUE', severity: 7, description: 'Very tired today' },
        result: {
          message: 'Successfully logged fatigue event.',
          event: { id: 'event-1', category: 'FATIGUE', severity: 7 }
        }
      }
    ]

    expect(hasSuccessfulMutatingToolResult(completedWrite)).toBe(true)
    expect(shouldRetryEmptyToolResponse(0, completedWrite)).toBe(false)
    expect(buildEmptyResponseFallbackFromToolResults(completedWrite)).toBe(
      'Successfully logged fatigue event.'
    )

    // A model retry could paraphrase these arguments, so it must never be entered.
    expect(
      shouldRetryEmptyToolResponse(0, [
        {
          ...completedWrite[0],
          args: { category: 'FATIGUE', severity: 6, description: 'Feeling exhausted today' }
        }
      ])
    ).toBe(false)
  })

  describe('with a change that failed', () => {
    it('still names a refused workout when one on another day was created', () => {
      const create = (date: string, success: boolean) => ({
        toolName: 'create_planned_workout',
        args: { date },
        result: success ? { message: 'Created.', success } : { error: 'Refused.', success }
      })
      const results = [create('2026-01-06', false), create('2026-01-08', true)]
      expect(buildEmptyResponseFallbackFromToolResults(results)).toContain(
        'reported an error: create planned workout'
      )
      expect(
        buildEmptyResponseFallbackFromToolResults([...results, create('2026-01-06', true)])
      ).toBe('- 2026-01-08: Created.\n- 2026-01-06: Created.')
    })

    const call = (toolName: string, workoutId: string | undefined, success: boolean) => ({
      toolName,
      args: workoutId ? { workout_id: workoutId } : {},
      result: success ? { message: `${toolName} done.`, success } : { error: 'No units.', success }
    })
    const text = (...results: any[]) => buildEmptyResponseFallbackFromToolResults(results)
    const created = call('create_planned_workout', undefined, true)
    const refused = call('set_planned_workout_structure', 'w1', false)

    it('names it after another one was saved', () => {
      expect(text(created, refused)).toBe(
        'create_planned_workout done.\n\nOne part reported an error: set planned workout structure. Please check the result, or ask me to try that part again.'
      )
    })

    it.each([
      'set_planned_workout_structure',
      'patch_planned_workout_structure',
      'adjust_planned_workout'
    ])('does not name it once %s saved the same workout', (toolName) => {
      expect(text(created, refused, call(toolName, 'w1', true))).toBe(`${toolName} done.`)
    })

    it('still names it when the same tool saved another workout', () => {
      expect(text(refused, call('set_planned_workout_structure', 'w2', true))).toContain(
        'reported an error: set planned workout structure'
      )
    })

    const change = (toolName: string, args: any, success: boolean) => ({
      toolName,
      args,
      result: success ? { message: 'Saved.', success } : { error: 'Refused.', success }
    })
    const DAY = { date: '2026-01-06' }

    it.each<[string, any, any]>([
      ['update_training_availability', { day_of_week: 1 }, { day_of_week: 2 }],
      [
        'log_nutrition_meal',
        { ...DAY, meal_type: 'lunch', items: [{ name: 'Rice' }] },
        { ...DAY, meal_type: 'dinner', items: [{ name: 'Rice' }] }
      ],
      [
        'log_nutrition_meal',
        { ...DAY, meal_type: 'lunch', items: [{ name: 'Rice' }, { name: 'Banana' }] },
        { ...DAY, meal_type: 'lunch', items: [{ name: 'Rice' }] }
      ],
      [
        'delete_nutrition_item',
        { ...DAY, meal_type: 'lunch', item_id: 'i1' },
        { ...DAY, meal_type: 'lunch', item_id: 'i2' }
      ],
      [
        'delete_nutrition_item',
        { ...DAY, meal_type: 'lunch', item_name: 'Banana' },
        { ...DAY, meal_type: 'lunch', item_name: 'Rice' }
      ],
      [
        'patch_nutrition_items',
        { ...DAY, meal_type: 'lunch', updates: [{ item_id: 'i1' }] },
        { ...DAY, meal_type: 'lunch', updates: [{ item_id: 'i2' }] }
      ],
      [
        'lock_meal_to_plan',
        { ...DAY, window_type: 'PRE_WORKOUT#1' },
        { ...DAY, window_type: 'PRE_WORKOUT#2' }
      ],
      ['update_training_week', { week_id: 'w1', tss_target: 1 }, { week_id: 'w2', tss_target: 1 }],
      ['forget_memory', { memoryId: 'm1' }, { memoryId: 'm2' }],
      ['remember_memory', { content: 'Hates swimming' }, { content: 'Owns a trainer' }],
      ['update_user_profile', { ftp: 250 }, { weight: 70 }],
      ['update_workout', { workout_id: 'w1', title: 'A' }, { workout_id: 'w1', rpe: 5 }],
      [
        'create_planned_workout',
        { ...DAY, type: 'Ride', title: 'Endurance ride' },
        { ...DAY, type: 'WeightTraining', title: 'Core' }
      ],
      [
        'record_wellness_event',
        { category: 'FATIGUE', event_type: 'SYMPTOM', severity: 5 },
        { category: 'MUSCLE_PAIN', event_type: 'SYMPTOM', severity: 5 }
      ],
      ['log_hydration_intake', { ...DAY, volume_ml: 500 }, { ...DAY, volume_ml: 300 }]
    ])('still names a failed %s when another target was saved', (toolName, failed, saved) => {
      expect(text(change(toolName, failed, false), change(toolName, saved, true))).toContain(
        'reported an error'
      )
    })

    it.each<[string, any, any]>([
      ['update_training_availability', { day_of_week: 'Monday' }, { day_of_week: 1 }],
      ['create_planned_workout', { date: '01-06' }, DAY],
      ['create_planned_workout', { date: '2026-1-6' }, DAY],
      ['create_planned_workout', { date: 'tomorrow' }, DAY],
      ['create_planned_workout', { date: '2026-02-30' }, { date: '2026-02-28' }],
      [
        'create_planned_workout',
        { ...DAY, type: 'Cycling', title: 'Tempo' },
        { ...DAY, type: 'Ride', title: 'Tempo ride' }
      ],
      [
        'delete_nutrition_item',
        { ...DAY, meal_type: 'snack', item_name: 'Bannana' },
        { ...DAY, meal_type: 'snacks', item_name: 'Banana' }
      ],
      [
        'delete_nutrition_item',
        { ...DAY, meal_type: 'lunch', item_name: 'Oats' },
        { ...DAY, meal_type: 'lunch', item_id: 'i1' }
      ],
      [
        'reschedule_planned_workout',
        { title_contains: 'Run', current_date: '2026-01-06' },
        { workout_id: 'w1' }
      ],
      [
        'update_planned_workout',
        { workout_id: 'w1', duration_seconds: 3600 },
        { workout_id: 'w1', duration_minutes: 60 }
      ],
      [
        'create_nutrition_plan',
        { start_date: '2026-01-12', end_date: '2026-01-06' },
        { start_date: '2026-01-06', end_date: '2026-01-12' }
      ],
      ['record_wellness_event', { category: 'TIRED' }, { category: 'FATIGUE' }]
    ])('does not name a %s that was corrected', (toolName, failed, saved) => {
      expect(text(change(toolName, failed, false), change(toolName, saved, true))).toBe('Saved.')
    })

    it('does not name a combined move that the edit tool saved, unless a part is missing', () => {
      const move = { workout_id: 'w1', new_date: '2026-01-08', duration_minutes: 45 }
      const failed = change('reschedule_planned_workout', move, false)
      const edit = (args: any) =>
        change('update_planned_workout', { workout_id: 'w1', ...args }, true)

      expect(text(failed, edit({ date: '2026-01-08', duration_minutes: 45 }))).toBe('Saved.')
      expect(text(failed, edit({ date: '2026-01-08' }))).toContain('reported an error')
    })

    it('names a move whose start time the edit tool left out', () => {
      const move = { workout_id: 'w1', new_date: '2026-01-08', new_time_of_day: '18:00' }
      const failed = change('reschedule_planned_workout', move, false)
      const edit = (args: any) =>
        change('update_planned_workout', { workout_id: 'w1', date: '2026-01-08', ...args }, true)

      expect(text(failed, edit({}))).toContain('reported an error')
      expect(text(failed, edit({ time_of_day: '18:00' }))).toBe('Saved.')
    })

    const meal = (items: any[], success: boolean) =>
      change('log_nutrition_meal', { ...DAY, meal_type: 'snacks', items }, success)
    const banana = { name: 'Banana' }

    it.each<[any[], any[]]>([
      [[banana, banana], [banana]],
      [
        [
          { ...banana, logged_at: '09:00' },
          { ...banana, logged_at: '14:00' }
        ],
        [{ ...banana, logged_at: '09:00' }]
      ],
      [[{ ...banana, logged_at: '14:00' }], [{ ...banana, logged_at: '09:00' }]],
      [[{ name: 'Milk' }, { name: 'Chocolate milk' }], [{ name: 'Chocolate milk' }]]
    ])('still names the food of %j that %j leaves out (CW-1588)', (failed, saved) => {
      expect(text(meal(failed, false), meal(saved, true))).toContain('reported an error')
    })

    it.each<[any[], any[][]]>([
      [
        [banana, banana],
        [[banana], [banana]]
      ],
      [
        [
          { ...banana, logged_at: '09:00' },
          { ...banana, logged_at: '14:00' }
        ],
        [[{ ...banana, logged_at: '14:00' }], [{ ...banana, logged_at: '09:00' }]]
      ],
      [[{ ...banana, quantity: '0 g' }], [[{ ...banana, quantity: '120 g' }]]],
      [[{ ...banana, logged_at: '09:00' }], [[{ ...banana, logged_at: '2026-01-06T08:00:00Z' }]]],
      [
        [{ name: 'Milk' }, { name: 'Chocolate milk' }],
        [[{ name: 'Chocolate milk' }, { name: 'Milk' }]]
      ]
    ])('does not name the food of %j that %j saved', (failed, saved) => {
      expect(text(meal(failed, false), ...saved.map((items) => meal(items, true)))).not.toContain(
        'reported an error'
      )
    })

    it('does not name a change that was repaired in two calls', () => {
      const profile = (args: any, success: boolean) => change('update_user_profile', args, success)
      const failed = profile({ ftp: 250, weight: 70 }, false)
      expect(text(failed, profile({ ftp: 250 }, true))).toContain('reported an error')
      expect(text(failed, profile({ ftp: 250 }, true), profile({ weight: 70 }, true))).toBe(
        'Saved.'
      )
    })
  })

  it('treats structure mutations as successful writes for empty-response retry guards', () => {
    const setStructure = [
      {
        toolName: 'set_planned_workout_structure',
        args: { plannedWorkoutId: 'pw-1', structure: { steps: [] } },
        result: { message: 'Workout structure updated.', success: true }
      }
    ]
    const modifyPlanStructure = [
      {
        toolName: 'modify_training_plan_structure',
        args: { planId: 'plan-1', blocks: [] },
        result: { message: 'Training plan structure updated.', success: true }
      }
    ]

    expect(hasSuccessfulMutatingToolResult(setStructure)).toBe(true)
    expect(shouldRetryEmptyToolResponse(0, setStructure)).toBe(false)
    expect(hasSuccessfulMutatingToolResult(modifyPlanStructure)).toBe(true)
    expect(shouldRetryEmptyToolResponse(0, modifyPlanStructure)).toBe(false)
  })

  it('retries a successful read once but returns no fallback when every tool failed', () => {
    expect(
      shouldRetryEmptyToolResponse(0, [
        { toolName: 'get_workout_details', result: { title: 'Morning Run' } }
      ])
    ).toBe(true)
    expect(
      buildEmptyResponseFallbackFromToolResults([
        { toolName: 'get_workout_details', result: { error: 'Workout not found' } },
        { toolName: 'record_wellness_event', result: { success: false, error: 'Failed' } }
      ])
    ).toBeNull()
  })

  it('summarizes workout collections and bounded read-tool messages', () => {
    expect(
      buildEmptyResponseFallbackFromToolResults([
        {
          toolName: 'get_recent_workouts',
          result: {
            count: 1,
            workouts: [
              {
                title: 'Lunch Run',
                date: '2026-07-20',
                sport: 'Run',
                duration: 3600,
                tss: 55
              }
            ]
          }
        }
      ])
    ).toContain('**Lunch Run** — 2026-07-20 · Run · 60 min · TSS 55')

    expect(
      buildEmptyResponseFallbackFromToolResults([
        {
          toolName: 'get_workout_streams',
          result: {
            message: 'Stream access restricted for performance. Use workout details instead.'
          }
        }
      ])
    ).toContain('Stream access restricted')
  })
})

describe('chat room summary scheduling', () => {
  it('schedules summarization for untitled rooms', async () => {
    await expect(
      scheduleChatRoomSummaryIfNeeded({
        roomId: 'room_1',
        userId: 'user_1',
        roomName: 'New Chat',
        roomMetadata: {}
      })
    ).resolves.toBe(true)

    expect(dispatchTaskMock).toHaveBeenCalledWith('summarize-chat', {
      roomId: 'room_1',
      userId: 'user_1'
    })
  })

  it('schedules summarization when metadata is still missing', async () => {
    expect(
      shouldScheduleChatRoomSummary({
        roomName: 'Half Ironman Build',
        roomMetadata: {
          titleGeneratedAt: '2026-03-17T10:00:00.000Z'
        }
      })
    ).toBe(true)
  })

  it('skips scheduling once title and summary metadata already exist', async () => {
    prismaMock.chatMessage.findUnique.mockResolvedValue({ createdAt: new Date() })
    prismaMock.chatMessage.findMany.mockResolvedValue([])

    await expect(
      scheduleChatRoomSummaryIfNeeded({
        roomId: 'room_2',
        userId: 'user_2',
        roomName: 'Half Ironman Build',
        roomMetadata: {
          titleGeneratedAt: '2026-03-17T10:00:00.000Z',
          historySummary: 'User is preparing for a half ironman.',
          lastSummarizedMessageId: 'msg_99'
        }
      })
    ).resolves.toBe(false)

    expect(dispatchTaskMock).not.toHaveBeenCalled()
  })
})

describe('executeChatTurn approval continuation', () => {
  const pendingCall = {
    toolCallId: 'call_1',
    name: 'delete_planned_workout',
    toolName: 'delete_planned_workout',
    args: { workout_id: 'workout-1' }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    executeToolMock.mockResolvedValue({ success: true, message: 'Workout deleted.' })
    streamTextMock.mockImplementation(() => {
      throw new Error('model reached')
    })
    prismaMock.llmUsage.create.mockResolvedValue({ id: 'usage-1' })
    prismaMock.llmUsage.update.mockResolvedValue({})
    prismaMock.chatTurn.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.chatMessage.findMany.mockResolvedValue([
      {
        id: 'assistant-1',
        createdAt: new Date('2026-01-01T10:00:00Z'),
        metadata: { pendingApprovals: [pendingCall] },
        turn: { finishedAt: new Date('2026-01-01T10:00:05Z') }
      }
    ])
    prismaMock.chatTurn.findUnique.mockResolvedValue({
      id: 'turn-2',
      roomId: 'room-1',
      userId: 'user-1',
      userMessageId: 'tool-1',
      lineageId: 'turn-1',
      runId: 'run-1',
      room: { metadata: {}, deletedAt: null, name: 'Room', _count: { messages: 3 } },
      metadata: {
        request: {
          messages: [
            { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Delete my workout' }] },
            {
              id: 'assistant-1',
              role: 'assistant',
              parts: [
                {
                  type: 'tool-delete_planned_workout',
                  toolCallId: 'call_1',
                  state: 'approval-requested',
                  input: pendingCall.args,
                  approval: { id: 'call_1' }
                }
              ]
            },
            {
              id: 'tool-1',
              role: 'tool',
              createdAt: '2026-01-01T10:05:00.000Z',
              parts: [
                {
                  type: 'tool-approval-response',
                  toolCallId: 'call_1',
                  approvalId: 'call_1',
                  approved: true
                }
              ]
            }
          ]
        }
      }
    })

    vi.spyOn(chatTurnService, 'tryStartExecution').mockResolvedValue({ id: 'turn-2' } as any)
    vi.spyOn(chatTurnService, 'recordEvent').mockResolvedValue({} as any)
    vi.spyOn(chatTurnService, 'createAssistantDraft').mockResolvedValue({
      id: 'assistant-2',
      content: ' ',
      createdAt: new Date(),
      metadata: {}
    } as any)
    vi.spyOn(chatTurnService, 'updateAssistantDraft').mockResolvedValue({
      id: 'assistant-2',
      content: ' ',
      createdAt: new Date(),
      metadata: {}
    } as any)
    vi.spyOn(chatTurnService, 'upsertToolResultMessage').mockResolvedValue({} as any)
    vi.spyOn(chatTurnService, 'heartbeat').mockResolvedValue({ count: 1 } as any)
    vi.spyOn(chatTurnService, 'updateStatusIfOwned').mockResolvedValue({ count: 1 } as any)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('executes an approved draft that was not cancelled', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)

    await expect(executeChatTurn('turn-2', 'run-1')).resolves.toMatchObject({ success: true })

    expect(executeToolMock).toHaveBeenCalledTimes(1)
    expect(streamTextMock).not.toHaveBeenCalled()
  })

  it('lets the model explain a warning about the training load (CW-1534)', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)
    executeToolMock.mockResolvedValue({ success: true, training_load_warning: 'Far more.' })

    await executeChatTurn('turn-2', 'run-1').catch(() => {})

    expect(executeToolMock).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(streamTextMock.mock.calls[0]?.[0].messages)).toContain('Far more.')
  })

  it('gives the model the date and the draft of a reply in words (CW-1543)', async () => {
    const turn = await prismaMock.chatTurn.findUnique()
    const { messages } = turn.metadata.request
    const text = 'Approve it, but only for Friday'
    messages[2] = {
      id: 'user-2',
      role: 'user',
      content: text,
      createdAt: '2026-01-01T10:05:00.000Z',
      parts: [{ type: 'text', text }]
    }

    await executeChatTurn('turn-2', 'run-1').catch(() => {})

    const sent = JSON.stringify(streamTextMock.mock.calls[0]?.[0].messages)
    expect(sent).toContain(`[Sent Thu 2026-01-01] ${text}`)
    expect(sent).toContain('NOT carried out')
    expect(sent).toContain('workout-1')
    expect(executeToolMock).not.toHaveBeenCalled()
    // Neither is stored or shown.
    expect(
      JSON.stringify(vi.mocked(chatTurnService.updateAssistantDraft).mock.calls)
    ).not.toContain('[Sent')
    expect(messages[2].parts).toEqual([{ type: 'text', text }])
  })

  it('checks that the action still applies to what the athlete was shown', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)
    const approval = { ...pendingCall, targetHash: 'shown' }
    const messages = await prismaMock.chatMessage.findMany()
    messages[0].metadata.pendingApprovals = [approval]
    const refusal = { success: false as const, error: 'Changed.' }
    const refuse = vi.spyOn(approvalPins, 'refuseChangedTarget').mockResolvedValue(refusal)

    await executeChatTurn('turn-2', 'run-1')

    const { context } = executeToolMock.mock.calls[0]![1]
    expect(context.isApproved).toBe(true)
    expect(context.preparedAt).toEqual(messages[0].createdAt)
    await expect(context.refuseBeforeRun()).resolves.toBe(refusal)
    expect(refuse).toHaveBeenCalledWith('user-1', {
      toolName: approval.toolName,
      args: approval.args,
      targetHash: 'shown'
    })
  })

  it('gives the tool what the approval was prepared for', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)
    const messages = await prismaMock.chatMessage.findMany()
    messages[0].metadata.pendingApprovals = [
      { ...pendingCall, targetHash: 'shown', isTargetUnknown: true, plannedWorkoutIds: ['ride'] }
    ]
    const refusal = { success: false as const, error: 'Changed.' }
    const refuse = vi.spyOn(approvalPins, 'refuseChangedRecord').mockReturnValue(refusal)

    await executeChatTurn('turn-2', 'run-1')

    const { context } = executeToolMock.mock.calls[0]![1]
    expect(context.plannedWorkoutIds).toEqual(['ride'])
    await expect(context.refuseBeforeRun()).resolves.toMatchObject({ success: false })
    expect(context.refuseIfChanged({ id: 'day' })).toBe(refusal)
    expect(refuse).toHaveBeenCalledWith(
      {
        toolName: pendingCall.toolName,
        args: pendingCall.args,
        targetHash: 'shown',
        plannedWorkoutIds: ['ride']
      },
      { id: 'day' }
    )
  })

  it.each([
    ['approved again and refused again', true, 'The day is full.'],
    ['declined', false, 'execution-denied']
  ])(
    'gives the model the new answer when a refused action is %s',
    async (_name, approved, answer) => {
      prismaMock.chatMessage.findFirst.mockResolvedValue(null)
      executeToolMock.mockResolvedValue({ error: 'The day is full.' })
      const { messages } = (await prismaMock.chatTurn.findUnique()).metadata.request
      messages.at(-1).parts[0].approved = approved
      messages.splice(
        2,
        0,
        {
          id: 'tool-0',
          role: 'tool',
          parts: [
            {
              type: 'tool-result',
              toolCallId: 'call_1',
              toolName: 'delete_planned_workout',
              result: { error: 'The time changed.' }
            }
          ]
        },
        { id: 'answer-0', role: 'assistant', parts: [{ type: 'text', text: 'It failed.' }] }
      )

      await executeChatTurn('turn-2', 'run-1').catch(() => null)

      const prompt = streamTextMock.mock.calls[0]?.[0].messages
      expect(prompt.at(-1).role).toBe('tool')
      expect(JSON.stringify(prompt.at(-1))).toContain(answer)
      expect(JSON.stringify(prompt)).not.toContain('The time changed.')
      expect(JSON.stringify(prompt).match(/"type":"tool-call"/g)).toHaveLength(1)
    }
  )

  describe('without any chat allowance left', () => {
    const quotaError = Object.assign(new Error('Quota exceeded'), { statusCode: 429 })

    beforeEach(() => {
      vi.mocked(checkQuota).mockRejectedValue(quotaError)
      vi.spyOn(chatTurnService, 'updateStatus').mockResolvedValue({} as any)
    })

    afterEach(() => {
      vi.mocked(checkQuota).mockReset()
    })

    it('still carries out an approved action', async () => {
      prismaMock.chatMessage.findFirst.mockResolvedValue(null)

      await expect(executeChatTurn('turn-2', 'run-1')).resolves.toMatchObject({ success: true })

      expect(executeToolMock).toHaveBeenCalledTimes(1)
      expect(streamTextMock).not.toHaveBeenCalled()
    })

    it('refuses an approval for a cancelled draft', async () => {
      prismaMock.chatMessage.findFirst.mockResolvedValue({ id: 'user-2' })

      await expect(executeChatTurn('turn-2', 'run-1')).rejects.toBe(quotaError)

      expect(executeToolMock).not.toHaveBeenCalled()
      expect(chatTurnService.tryStartExecution).not.toHaveBeenCalled()
    })

    it('completes a declined action without asking the model', async () => {
      prismaMock.chatMessage.findFirst.mockResolvedValue(null)
      const turn = await prismaMock.chatTurn.findUnique()
      turn.metadata.request.messages.at(-1).parts[0].approved = false

      await expect(executeChatTurn('turn-2', 'run-1')).resolves.toMatchObject({ success: true })

      expect(executeToolMock).not.toHaveBeenCalled()
      expect(streamTextMock).not.toHaveBeenCalled()
      expect(chatTurnService.updateStatusIfOwned).toHaveBeenCalledWith(
        'turn-2',
        expect.anything(),
        'COMPLETED',
        expect.anything()
      )
    })

    it('refuses a normal message', async () => {
      const turn = await prismaMock.chatTurn.findUnique()
      turn.metadata.request.messages.length = 1

      await expect(executeChatTurn('turn-2', 'run-1')).rejects.toBe(quotaError)

      expect(streamTextMock).not.toHaveBeenCalled()
    })
  })

  it('runs a queued turn with the answer the previous turn finished in the meantime', async () => {
    const turnA = { id: 'turn-a', userMessageId: 'user-a', status: 'COMPLETED', metadata: {} }
    const turnB = { id: 'turn-b', userMessageId: 'user-b', status: 'RECEIVED', metadata: {} }
    const base = { files: null, metadata: {} }
    prismaMock.chatMessage.findMany.mockResolvedValue([
      { ...base, id: 'user-a', senderId: 'user-1', content: 'Create a workout', turn: turnA },
      { ...base, id: 'answer-a', senderId: 'ai_agent', content: 'Created it.', turn: turnA },
      { ...base, id: 'user-b', senderId: 'user-1', content: 'Move it to Friday', turn: turnB }
    ])
    const turn = {
      ...(await prismaMock.chatTurn.findUnique()),
      id: 'turn-b',
      userMessageId: 'user-b',
      metadata: {
        request: {
          content: 'Move it to Friday',
          files: [{ url: 'https://files.test/b.png', mediaType: 'image/png' }],
          messages: [
            { id: 'user-b', role: 'user', parts: [{ type: 'text', text: 'Move it to Friday' }] }
          ]
        }
      }
    }
    prismaMock.chatTurn.findUnique.mockResolvedValue(turn)

    await expect(executeChatTurn('turn-b', 'run-1')).rejects.toThrow('model reached')

    const modelInput = JSON.stringify(streamTextMock.mock.calls[0]?.[0].messages)
    expect(modelInput.match(/Create a workout/g)).toHaveLength(1)
    expect(modelInput.match(/Created it\./g)).toHaveLength(1)
    expect(modelInput.match(/Move it to Friday/g)).toHaveLength(1)

    const saved = vi.mocked(chatTurnService.tryStartExecution).mock.calls[0]?.[2]?.metadata as any
    expect(saved.request.messages.map((message: any) => message.id)).toEqual([
      'user-a',
      'answer-a',
      'user-b'
    ])
    expect(saved.request.files).toHaveLength(1)
    // Later status updates of the same run must not put the old history back.
    for (const call of vi.mocked(chatTurnService.updateStatusIfOwned).mock.calls) {
      expect((call[3]?.metadata as any).request).toEqual(saved.request)
    }
  })

  it('fails the turn at once when its history cannot be read', async () => {
    vi.spyOn(chatTurnService, 'resolveExecutionRequest').mockRejectedValue(new Error('db down'))

    await expect(executeChatTurn('turn-2', 'run-1')).rejects.toThrow('db down')

    expect(chatTurnService.updateStatusIfOwned).toHaveBeenCalledWith(
      'turn-2',
      'run-1',
      'FAILED',
      expect.objectContaining({ failureReason: 'Chat turn failed before execution.' })
    )
    expect(sendToUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ turnId: 'turn-2', status: 'FAILED', quotaExceeded: false })
    )
    expect(chatTurnService.tryStartExecution).not.toHaveBeenCalled()
  })

  it('reports no failure for a turn that another run has by now', async () => {
    vi.spyOn(chatTurnService, 'resolveExecutionRequest').mockRejectedValue(new Error('db down'))
    vi.mocked(chatTurnService.updateStatusIfOwned).mockResolvedValue({ count: 0 } as any)

    await expect(executeChatTurn('turn-2', 'run-1')).rejects.toThrow('db down')

    expect(sendToUser).not.toHaveBeenCalled()
  })

  it('tells the model why an approved change was not made', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)
    executeToolMock.mockResolvedValue({ success: false, error: 'Planned workout not found.' })

    await expect(executeChatTurn('turn-2', 'run-1')).rejects.toThrow('model reached')

    expect(JSON.stringify(streamTextMock.mock.calls[0]?.[0].messages)).toContain(
      'Planned workout not found.'
    )
  })

  it('fails the turn when an approved change throws', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)
    executeToolMock.mockRejectedValue(new Error('database down'))

    await expect(executeChatTurn('turn-2', 'run-1')).rejects.toThrow('database down')

    expect(chatTurnService.updateAssistantDraft).not.toHaveBeenCalled()
    expect(prismaMock.chatTurn.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) })
    )
  })

  it('records the tokens of an answered turn once', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue({ id: 'user-2' })
    streamTextMock.mockImplementation((options) => ({
      consumeStream: async () => {
        await options.onEnd({
          text: 'Done.',
          usage: { inputTokens: 40, outputTokens: 10 },
          toolCalls: [],
          toolResults: []
        })
      }
    }))

    await executeChatTurn('turn-2', 'run-1')

    const billed = prismaMock.llmUsage.create.mock.calls
      .map(([call]) => call.data)
      .filter((data) => data.totalTokens)
    expect(billed).toEqual([expect.objectContaining({ operation: 'chat', totalTokens: 50 })])
  })

  it('does not execute an approval for a draft the user cancelled with a text reply', async () => {
    prismaMock.chatMessage.findFirst.mockResolvedValue({ id: 'user-2' })

    await expect(executeChatTurn('turn-2', 'run-1')).rejects.toThrow('model reached')

    expect(executeToolMock).not.toHaveBeenCalled()
    expect(JSON.stringify(streamTextMock.mock.calls[0]?.[0].messages)).toContain('execution-denied')
  })
})

describe('fallback answers that list only a part (CW-1496)', () => {
  it('names the whole period and its averages for a long wellness history', () => {
    // Newest first, as the tool returns it
    const metrics = Array.from({ length: 50 }, (_, index) => ({
      date: `day-${50 - index}`,
      sleep: { hours: index < 25 ? 8 : 6 }
    }))

    const answer = buildEmptyResponseFallbackFromToolResults([
      { toolName: 'get_wellness_metrics', result: { metrics } }
    ])

    expect(answer).toContain('newest 7 of 50 recorded days, day-1 to day-50')
    expect(answer).toContain('sleep 7h (6h → 8h)')
  })

  it('says how many workouts it leaves out', () => {
    const workouts = Array.from({ length: 12 }, () => ({ title: 'Ride' }))

    const answer = buildEmptyResponseFallbackFromToolResults([
      { toolName: 'get_recent_workouts', result: { workouts } }
    ])

    expect(answer).toContain('Showing 8 of 12 workouts.')
  })
})

describe('fallback answers for several sessions', () => {
  const create = (date: string, result: object = {}) => ({
    toolName: 'create_planned_workout',
    args: { date, title: 'Easy' },
    result: { success: true, date, workout_id: date, message: 'Created.', ...result }
  })
  const noSteps = {
    workout_saved: true,
    structure_generation: 'failed',
    structure_error: 'x',
    message: 'Saved.'
  }

  it('lists every saved session with what is missing', () => {
    const answer = buildEmptyResponseFallbackFromToolResults([
      create('2027-01-04', noSteps),
      create('2027-01-05'),
      { toolName: 'create_planned_workout', args: { date: '2027-01-06' }, result: { error: 'No.' } }
    ])

    expect(answer).toContain(
      '- 2027-01-04 Easy: The workout was saved, but interval generation failed'
    )
    expect(answer).toContain('- 2027-01-05 Easy: Created.')
    expect(answer).toContain('create planned workout (2027-01-06)')
  })

  it('no longer reports steps that a retry added', () => {
    const answer = buildEmptyResponseFallbackFromToolResults([
      create('2027-01-04', noSteps),
      {
        toolName: 'generate_planned_workout_structure',
        args: { workout_id: '2027-01-04' },
        result: { success: true, message: 'Structure regeneration started.' }
      }
    ])

    expect(answer).toBe('Structure regeneration started.')
  })

  const warning = (minutes: number) => ({
    training_load_warning: `Saved as asked, but it is far more than the athlete is used to: the week from 2027-01-04 now has ${minutes} minutes of training, against 60 minutes a week lately. Tell the athlete so.`
  })

  it('keeps one load warning for a week, with its latest numbers', () => {
    const answer = buildEmptyResponseFallbackFromToolResults(
      [create('2027-01-04', warning(300)), create('2027-01-05', warning(360))],
      'de'
    )!

    expect(answer).toContain('die Woche ab 2027-01-04 hat jetzt 360 Minuten Training')
    expect(answer).not.toContain('300 Minuten')
    expect(answer).not.toContain('Tell the athlete')
  })

  it('keeps the load warning of an approval that no model answers', () => {
    const answer = buildApprovedContinuationConfirmation('create_planned_workout', {
      success: true,
      message: 'Created.',
      ...warning(300)
    })

    expect(answer).toContain('Created.\n\nSaved, but this is far more than you are used to')
    expect(answer).toContain('now has 300 minutes of training')
  })
})
