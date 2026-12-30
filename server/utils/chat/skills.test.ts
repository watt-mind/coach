import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  classifyChatSkills,
  composeSkillInstructions,
  expandSkillSelectionForRequest,
  getChatSkillManifests,
  getContinuationSkillSelection,
  getFalseMissingReplySkillSelection,
  getPendingApprovalSkillSelection,
  getRetryContinuationSkillSelection,
  getSkillIdsForToolNames,
  resolveApprovalToolNamesForSelection,
  selectToolsForSkills
} from './skills'
import { isMutatingChatTool } from './turns'

const generateObjectMock = vi.fn()
const llmUsageCreateMock = vi.fn().mockResolvedValue(null)

vi.mock('ai', () => ({
  generateObject: (...args: any[]) => generateObjectMock(...args)
}))

vi.mock('../ai-operation-settings', () => ({
  getSmallJobModelId: async () => 'gemini-3.1-flash-lite'
}))

vi.mock('../db', () => ({
  prisma: {
    llmUsage: {
      create: (...args: any[]) => llmUsageCreateMock(...args)
    }
  }
}))

describe('selectToolsForSkills', () => {
  it('returns only the declared tools for the selected skills', () => {
    const tools = selectToolsForSkills(
      {
        ticket_create: { name: 'ticket_create' },
        ticket_get: { name: 'ticket_get' },
        get_planned_workouts: { name: 'get_planned_workouts' },
        sync_data: { name: 'sync_data' }
      },
      ['support'],
      { useTools: true }
    )

    expect(Object.keys(tools)).toEqual(['ticket_create', 'ticket_get'])
    expect(tools).not.toHaveProperty('get_planned_workouts')
    expect(tools).not.toHaveProperty('sync_data')
  })

  it('returns no tools for the general chat fallback', () => {
    const tools = selectToolsForSkills(
      {
        ticket_create: { name: 'ticket_create' },
        get_planned_workouts: { name: 'get_planned_workouts' }
      },
      ['general_chat'],
      { useTools: false }
    )

    expect(tools).toEqual({})
  })

  it('returns tools for the new profile and availability skills', () => {
    const tools = selectToolsForSkills(
      {
        get_user_profile: { name: 'get_user_profile' },
        update_user_profile: { name: 'update_user_profile' },
        get_training_availability: { name: 'get_training_availability' },
        update_training_availability: { name: 'update_training_availability' },
        ticket_create: { name: 'ticket_create' }
      },
      ['profile', 'availability'],
      { useTools: true }
    )

    expect(Object.keys(tools)).toEqual([
      'get_user_profile',
      'update_user_profile',
      'get_training_availability',
      'update_training_availability'
    ])
    expect(tools).not.toHaveProperty('ticket_create')
  })

  it('preserves helper tools for time and date-aware domains', () => {
    const tools = selectToolsForSkills(
      {
        log_nutrition_meal: { name: 'log_nutrition_meal' },
        get_current_time: { name: 'get_current_time' },
        resolve_temporal_reference: { name: 'resolve_temporal_reference' },
        ticket_create: { name: 'ticket_create' }
      },
      ['nutrition'],
      { useTools: true }
    )

    expect(Object.keys(tools)).toEqual([
      'log_nutrition_meal',
      'get_current_time',
      'resolve_temporal_reference'
    ])
    expect(tools).not.toHaveProperty('ticket_create')
  })

  it('keeps workout edit tools available for workout_update flows', () => {
    const tools = selectToolsForSkills(
      {
        search_workouts: { name: 'search_workouts' },
        get_workout_details: { name: 'get_workout_details' },
        update_workout: { name: 'update_workout' },
        update_workout_notes: { name: 'update_workout_notes' },
        update_workout_tags: { name: 'update_workout_tags' },
        analyze_activity: { name: 'analyze_activity' }
      },
      ['workout_update'],
      { useTools: true }
    )

    expect(Object.keys(tools)).toEqual([
      'search_workouts',
      'get_workout_details',
      'update_workout',
      'update_workout_notes',
      'update_workout_tags'
    ])
    expect(tools).not.toHaveProperty('analyze_activity')
  })
})

describe('expandSkillSelectionForRequest', () => {
  it('adds workout reads to a support request that also references a workout', () => {
    const result = expandSkillSelectionForRequest(
      {
        skillIds: ['support'],
        confidence: 0.9,
        useTools: true,
        reason: 'Report a bug.'
      },
      'Report this bug and inspect workout 5835e6e9 for me.'
    )

    expect(result.skillIds).toEqual(['support', 'workout_read'])
  })

  it('adds read-only workout and planning companions to analysis', () => {
    const result = expandSkillSelectionForRequest(
      { skillIds: ['analysis'], confidence: 0.8, useTools: true },
      'Analyze my training load and recent ride.'
    )

    expect(result.skillIds).toEqual(['planning_read', 'workout_read', 'analysis'])
    expect(result.skillIds).not.toContain('planning_write')
    expect(result.skillIds).not.toContain('workout_update')
  })

  it('does not expose tools when routing selected tool-free general chat', () => {
    const selection = { skillIds: ['general_chat'], confidence: 0.4, useTools: false } as const
    expect(expandSkillSelectionForRequest(selection as any, 'Tell me about workouts')).toBe(
      selection
    )
  })
})

describe('classifyChatSkills', () => {
  beforeEach(() => {
    generateObjectMock.mockReset()
    llmUsageCreateMock.mockClear()
  })

  it('normalizes a support routing result for a multilingual ticket prompt', async () => {
    generateObjectMock.mockResolvedValueOnce({
      object: {
        skillIds: ['support'],
        confidence: 0.94,
        useTools: true,
        extractMemories: false,
        reason: 'The user wants to create a ticket.'
      },
      usage: {
        inputTokens: 20,
        outputTokens: 5,
        inputTokenDetails: { cacheReadTokens: 0 },
        outputTokenDetails: { reasoningTokens: 0 }
      }
    })

    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-1',
      messages: [{ role: 'user', content: 'Kerlek hozz letre egy hibajegyet a bejelentkezesrol.' }]
    })

    expect(selection).toMatchObject({
      skillIds: ['support'],
      useTools: true,
      usedFallback: false,
      source: 'router'
    })
    expect(generateObjectMock).toHaveBeenCalledTimes(1)
  })

  it('normalizes a planning read route for upcoming workouts', async () => {
    generateObjectMock.mockResolvedValueOnce({
      object: {
        skillIds: ['planning_read'],
        confidence: 0.88,
        useTools: true,
        extractMemories: false,
        reason: 'The user is asking about upcoming planned workouts.'
      },
      usage: {
        inputTokens: 18,
        outputTokens: 6,
        inputTokenDetails: { cacheReadTokens: 0 },
        outputTokenDetails: { reasoningTokens: 0 }
      }
    })

    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-2',
      messages: [{ role: 'user', content: 'What are my upcoming workouts?' }]
    })

    expect(selection).toMatchObject({
      skillIds: ['planning_read'],
      useTools: true,
      usedFallback: false
    })
  })

  it('accepts an overlong reason and extra skills instead of rejecting the route', async () => {
    const object = {
      skillIds: ['support', 'planning_read', 'workout_read', 'profile'],
      confidence: 0.9,
      useTools: true,
      reason: 'word '.repeat(100)
    }
    generateObjectMock.mockResolvedValueOnce({ object, usage: {} })

    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-long',
      messages: [{ role: 'user', content: 'Kerlek hozz letre egy hibajegyet.' }]
    })

    const { schema } = generateObjectMock.mock.calls[0]![0]
    expect(schema.safeParse(object).success).toBe(true)
    expect(selection.skillIds).toHaveLength(3)
    expect(selection.reason!.length).toBeLessThanOrEqual(240)
  })

  it('falls back safely on low-confidence routing output', async () => {
    generateObjectMock.mockResolvedValueOnce({
      object: {
        skillIds: ['planning_read'],
        confidence: 0.3,
        useTools: true,
        extractMemories: true,
        reason: 'Uncertain.'
      },
      usage: {
        inputTokens: 12,
        outputTokens: 4,
        inputTokenDetails: { cacheReadTokens: 0 },
        outputTokenDetails: { reasoningTokens: 0 }
      }
    })

    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-3',
      messages: [{ role: 'user', content: 'hello there' }]
    })

    expect(selection).toMatchObject({
      skillIds: ['general_chat'],
      useTools: false,
      usedFallback: true,
      source: 'fallback'
    })
  })

  it('keeps a general-chat route but flags memory extraction when appropriate', async () => {
    generateObjectMock.mockResolvedValueOnce({
      object: {
        skillIds: ['general_chat'],
        confidence: 0.9,
        useTools: false,
        extractMemories: true,
        memoryReason: 'The user shared a durable preference.',
        reason: 'No tools needed for the reply.'
      },
      usage: {
        inputTokens: 18,
        outputTokens: 6,
        inputTokenDetails: { cacheReadTokens: 0 },
        outputTokenDetails: { reasoningTokens: 0 }
      }
    })

    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-4',
      messages: [{ role: 'user', content: 'I prefer morning workouts because evenings are busy.' }]
    })

    expect(selection).toMatchObject({
      skillIds: ['general_chat'],
      useTools: false,
      extractMemories: true,
      memoryReason: 'The user shared a durable preference.',
      usedFallback: false
    })
  })

  it('short-circuits false missing-reply complaints before support routing', async () => {
    const selection = await classifyChatSkills({
      userId: 'user-1',
      turnId: 'turn-false-missing-reply',
      messages: [
        { role: 'user', content: 'Hey' },
        { role: 'assistant', content: 'Yo, what is up?' },
        { role: 'user', content: 'why no text back?' }
      ]
    })

    expect(selection).toMatchObject({
      skillIds: ['general_chat'],
      useTools: false,
      source: 'fallback'
    })
    expect(generateObjectMock).not.toHaveBeenCalled()
  })
})

describe('getContinuationSkillSelection', () => {
  it('reuses the tool skill when continuing an approved tool action', () => {
    const selection = getContinuationSkillSelection([
      {
        role: 'assistant',
        parts: [
          {
            type: 'tool-ticket_create',
            toolCallId: 'call_1',
            state: 'approval-requested',
            approval: { id: 'call_1' }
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
            approved: true
          }
        ]
      }
    ])

    expect(selection).toMatchObject({
      skillIds: ['support'],
      useTools: true,
      source: 'continuation'
    })
  })

  it('does not keep continuation active for later unrelated user turns', () => {
    const selection = getContinuationSkillSelection([
      {
        role: 'assistant',
        parts: [
          {
            type: 'tool-ticket_create',
            toolCallId: 'call_1',
            state: 'approval-requested',
            approval: { id: 'call_1' }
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
            approved: true
          }
        ]
      },
      {
        role: 'user',
        content: 'create a new workout for tomorrow'
      }
    ])

    expect(selection).toBeNull()
  })
})

describe('getPendingApprovalSkillSelection', () => {
  it('keeps the original write skill available when approval is still pending', () => {
    const selection = getPendingApprovalSkillSelection([
      {
        role: 'assistant',
        metadata: {
          pendingApprovals: [
            {
              toolName: 'delete_planned_workout',
              toolCallId: 'call_1'
            }
          ]
        }
      },
      {
        role: 'user',
        content: "I can't see the approve button"
      }
    ])

    expect(selection).toMatchObject({
      useTools: true,
      source: 'pending_approval'
    })
    expect(selection?.skillIds).toEqual(['support', 'planning_write'])
  })

  it('keeps the original write skill available for plain approval replies', () => {
    const selection = getPendingApprovalSkillSelection([
      {
        role: 'assistant',
        metadata: {
          pendingApprovals: [
            {
              toolName: 'delete_planned_workout',
              toolCallId: 'call_1'
            }
          ]
        }
      },
      {
        role: 'user',
        content: 'yes'
      }
    ])

    expect(selection).toMatchObject({
      useTools: true,
      source: 'pending_approval',
      skillIds: ['planning_write']
    })
  })

  it('does not preserve pending approval for a new unrelated request', () => {
    const selection = getPendingApprovalSkillSelection([
      {
        role: 'assistant',
        metadata: {
          pendingApprovals: [
            {
              toolName: 'delete_planned_workout',
              toolCallId: 'call_1'
            }
          ]
        }
      },
      {
        role: 'user',
        content: 'ettem egy banant rogzitsd le'
      }
    ])

    expect(selection).toBeNull()
  })
})

describe('getFalseMissingReplySkillSelection', () => {
  it('keeps ambiguous missing-reply complaints in general chat when the assistant already replied', () => {
    const selection = getFalseMissingReplySkillSelection([
      {
        role: 'user',
        content: 'Hey'
      },
      {
        role: 'assistant',
        content: 'Yo, what is up?'
      },
      {
        role: 'user',
        content: 'why no text back?'
      }
    ])

    expect(selection).toMatchObject({
      skillIds: ['general_chat'],
      useTools: false
    })
  })

  it('does not suppress real support routing when there was no recent assistant reply', () => {
    const selection = getFalseMissingReplySkillSelection([
      {
        role: 'user',
        content: 'why no text back?'
      }
    ])

    expect(selection).toBeNull()
  })
})

describe('getRetryContinuationSkillSelection', () => {
  it('reuses the latest failed tool-enabled skill for retry-style follow-ups', () => {
    const selection = getRetryContinuationSkillSelection([
      {
        role: 'assistant',
        content: 'I hit a response issue while processing that. Please retry your last message.',
        metadata: {
          skillSelection: {
            skillIds: ['planning_write'],
            useTools: true
          }
        }
      },
      {
        role: 'user',
        content: 'probaljuk meg ujra'
      }
    ])

    expect(selection).toMatchObject({
      skillIds: ['planning_write'],
      useTools: true,
      source: 'retry_continuation'
    })
  })

  it('does not reuse retry context when there is no failed tool-enabled turn to anchor it', () => {
    const selection = getRetryContinuationSkillSelection([
      {
        role: 'assistant',
        content: 'Happy to help.',
        metadata: {
          skillSelection: {
            skillIds: ['general_chat'],
            useTools: false
          }
        }
      },
      {
        role: 'user',
        content: 'try again'
      }
    ])

    expect(selection).toBeNull()
  })
})

describe('resolveApprovalToolNamesForSelection', () => {
  it('derives approval rules from the selected tool definitions', async () => {
    const approvalToolNames = await resolveApprovalToolNamesForSelection(
      {
        ticket_create: { needsApproval: async () => true },
        ticket_get: { needsApproval: false },
        update_workout: { needsApproval: async () => true }
      },
      {
        useTools: true
      }
    )

    expect(approvalToolNames).toEqual(['ticket_create', 'update_workout'])
  })

  it('returns no approval rules when tools are disabled for the turn', async () => {
    const approvalToolNames = await resolveApprovalToolNamesForSelection(
      {
        ticket_create: { needsApproval: async () => true }
      },
      {
        useTools: false
      }
    )

    expect(approvalToolNames).toEqual([])
  })
})

describe('composeSkillInstructions', () => {
  it('falls back to general-chat guidance when the selected domain is tool-free for this turn', () => {
    const instructions = composeSkillInstructions('BASE', ['planning_read'], {
      useTools: false
    })

    expect(instructions).toContain('## General Chat Skill')
    expect(instructions).toContain('Domain context for this turn: planning_read')
    expect(instructions).not.toContain('Use planning read tools')
  })

  it('adds hard execution-integrity rules for tool-enabled turns', () => {
    const instructions = composeSkillInstructions('BASE', ['planning_write', 'support'], {
      useTools: true,
      approvalToolNames: ['delete_planned_workout']
    })

    expect(instructions).toContain('## Execution Integrity Rules')
    expect(instructions).toContain('Never claim that a write action was completed')
    expect(instructions).toContain('approval must come from a real tool call in this turn')
    expect(instructions).toContain('If the user reports that approval UI is missing or broken')
    expect(instructions).toContain('use discovery/read tools first to identify the exact target')
    expect(instructions).toContain('Do not finish a tool-enabled turn with zero tool calls')
  })

  it('requires tool-first approval instead of prose approval instructions', () => {
    const instructions = composeSkillInstructions('BASE', ['planning_write'], {
      useTools: true,
      approvalToolNames: ['create_planned_workout']
    })

    expect(instructions).toContain('Approval only exists after you emit the actual tool call')
    expect(instructions).toContain(
      'emit the tool call immediately and let the system render the approval UI'
    )
    expect(instructions).toContain('Do not ask the user to click **Approve**')
    expect(instructions).not.toContain(
      'tell the user you prepared the action and ask them to click **Approve**'
    )
  })

  it('omits approval wording entirely when tool approvals are disabled', () => {
    const instructions = composeSkillInstructions('BASE', ['planning_write', 'nutrition'], {
      useTools: true,
      aiRequireToolApproval: false
    })

    expect(instructions).not.toContain('## Active Approval Rules')
    expect(instructions).not.toContain('click **Approve**')
    expect(instructions).not.toContain('approval UI')
    expect(instructions).not.toContain('If approval is required')
    expect(instructions).toContain('call the planning mutation tool immediately')
    expect(instructions).toContain('call the relevant nutrition tool immediately')
  })

  it('reinforces discovery-before-mutation in planning and nutrition prompts', () => {
    const planningInstructions = composeSkillInstructions('BASE', ['planning_write'], {
      useTools: true
    })
    const nutritionInstructions = composeSkillInstructions('BASE', ['nutrition'], {
      useTools: true
    })

    expect(planningInstructions).toContain(
      'first use planning read/search tools to identify the exact target record'
    )
    expect(nutritionInstructions).toContain(
      'first inspect the relevant nutrition log to discover the exact item ID'
    )
  })

  it('requires historical nutrition lookup for same-as meal references', () => {
    const nutritionInstructions = composeSkillInstructions('BASE', ['nutrition'], {
      useTools: true
    })

    expect(nutritionInstructions).toContain(
      'same as yesterday", "same as last Friday", or "same as 2026-03-01"'
    )
    expect(nutritionInstructions).toContain(
      'first call `get_nutrition_log` for that historical date instead of estimating from memory'
    )
  })

  it('requires proportional reuse of historical meal macros when portions change', () => {
    const nutritionInstructions = composeSkillInstructions('BASE', ['nutrition'], {
      useTools: true
    })

    expect(nutritionInstructions).toContain(
      'If the user changes the portion size, scale the retrieved calories and macros proportionally'
    )
    expect(nutritionInstructions).toContain('rather than falling back to a generic estimate')
  })
})

describe('tools the instructions name (CW-1411)', () => {
  const manifests = getChatSkillManifests()

  it('offers accept_recommendation, also to run it once it is approved', () => {
    expect(manifests.recommendations.toolNames).toContain('accept_recommendation')
    expect(getSkillIdsForToolNames(['accept_recommendation'])).toEqual(['recommendations'])
    expect(isMutatingChatTool('accept_recommendation')).toBe(true)
  })

  it('offers the tool that saves a body weight together with the other values of a day', () => {
    expect(manifests.wellness.toolNames).toContain('update_user_profile')
    expect(manifests.wellness.approvalToolNames).toContain('update_user_profile')
    expect(manifests.wellness.instructionFragment).toContain(
      'save it with update_user_profile, with effective_date when it is from another day'
    )
  })

  it('creates a workout with named steps in one call', () => {
    expect(manifests.planning_write.instructionFragment).toContain(
      'call create_planned_workout once, with exactly those steps in structured_workout'
    )
  })
})

describe('routing guards and ordinary words (CW-1454)', () => {
  const failed = {
    role: 'assistant',
    content: 'I hit a response issue while processing that. Please retry your last message.',
    metadata: { skillSelection: { skillIds: ['planning_write'], useTools: true } }
  }
  const user = (content: string) => ({ role: 'user', content })

  it('ignores a draft that a later reply cancelled', () => {
    const draft = {
      role: 'assistant',
      content: 'Shall I move it?',
      metadata: { pendingApprovals: [{ toolCallId: 'c', toolName: 'reschedule_planned_workout' }] }
    }

    expect(
      getPendingApprovalSkillSelection([
        draft,
        user('Leave it where it is'),
        { role: 'assistant', content: 'Fine.' },
        user('Yes, log 500 ml milk for breakfast')
      ])
    ).toBeNull()
  })

  it.each([
    'I had oats again, log 80 g for breakfast',
    'Megint zabkását ettem, írd be a reggelihez 80 grammot'
  ])('does not take "%s" for a retry', (text) => {
    expect(getRetryContinuationSkillSelection([failed, user(text)])).toBeNull()
  })

  it('does not retry a failure that a later answer followed', () => {
    const messages = [failed, user('Hi'), { role: 'assistant', content: 'Hi!' }, user('try again')]

    expect(getRetryContinuationSkillSelection(messages)).toBeNull()
  })

  it.each([
    'again please',
    'That did not work at all, can you please try again?',
    'Kérlek próbáld meg újra'
  ])('retries on "%s"', (text) => {
    expect(getRetryContinuationSkillSelection([failed, user(text)])).not.toBeNull()
  })

  it('keeps the request of a message that asks for no reply', () => {
    const messages = [
      { role: 'assistant', content: 'Hi!' },
      user('Log 80 g of oats for breakfast, no reply needed')
    ]

    expect(getFalseMissingReplySkillSelection(messages)).toBeNull()
  })
})
