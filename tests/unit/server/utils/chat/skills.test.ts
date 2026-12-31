import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  classifyChatSkills,
  composeSkillInstructions,
  expandSkillSelectionForRequest,
  getDirectTimeQuestionSkillSelection,
  looksLikeDirectTimeQuestion,
  selectToolsForSkills
} from '../../../../../server/utils/chat/skills'

const generateObjectMock = vi.fn()
const llmUsageCreateMock = vi.fn().mockResolvedValue(null)

vi.mock('ai', () => ({
  generateObject: (...args: any[]) => generateObjectMock(...args)
}))

vi.mock('../../../../../server/utils/ai-operation-settings', () => ({
  getSmallJobModelId: async () => 'gemini-3.1-flash-lite'
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    llmUsage: {
      create: (...args: any[]) => llmUsageCreateMock(...args)
    }
  }
}))

describe('CW-193: direct time questions must not silently drop to a tool-less reply', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('looksLikeDirectTimeQuestion', () => {
    it.each([
      'What time is it?',
      "what's the time?",
      'What time is it for me?',
      'current time please',
      'Do you know what time it is?',
      'Hány óra van?'
    ])('detects "%s" as a direct time question', (text) => {
      expect(looksLikeDirectTimeQuestion(text)).toBe(true)
    })

    it.each([
      '',
      'How was my ride yesterday?',
      'What time should I do my workout today?',
      'What time is my next planned session?'
    ])('does not treat "%s" as a direct time question', (text) => {
      expect(looksLikeDirectTimeQuestion(text)).toBe(false)
    })
  })

  describe('CW-199: multilingual direct time questions', () => {
    it.each([
      ['German', 'Wie spät ist es?'],
      ['Spanish', '¿Qué hora es?'],
      ['French', 'Quelle heure est-il?'],
      ['Hungarian', 'Hány óra van?'],
      ['Hungarian', 'Mennyi az idő?'],
      ['Italian', 'Che ore sono?'],
      ['Italian', 'Che ora è?'],
      ['Dutch', 'Hoe laat is het?'],
      ['Russian', 'Который час?'],
      ['Russian', 'Сколько сейчас времени?'],
      ['Japanese', '今何時ですか？'],
      ['Chinese', '现在几点了？']
    ])('detects the %s phrasing "%s" as a direct time question', (_language, text) => {
      expect(looksLikeDirectTimeQuestion(text)).toBe(true)
    })

    it.each(['what time is my next session?', 'what time should I ride tomorrow?'])(
      'still does not treat the planning-flavored question "%s" as a direct time question',
      (text) => {
        expect(looksLikeDirectTimeQuestion(text)).toBe(false)
      }
    )
  })

  describe('CW-199: compound messages with an independent time-question clause', () => {
    it('detects a direct time question even when followed by a workout-domain clause', () => {
      expect(looksLikeDirectTimeQuestion('What time is it? Should I ride now?')).toBe(true)
    })

    it('detects a direct time question even when preceded by a workout-domain clause', () => {
      expect(looksLikeDirectTimeQuestion('Should I ride now? What time is it?')).toBe(true)
    })

    it('still excludes a single clause that mixes a time word with a domain word', () => {
      expect(looksLikeDirectTimeQuestion('What time should I ride tomorrow?')).toBe(false)
    })

    it('excludes a single clause that literally matches a time pattern but also names a domain word', () => {
      // Unlike the two cases above (which never match DIRECT_TIME_QUESTION_PATTERNS regardless
      // of the domain exclusion), this clause DOES match "what time is it" verbatim, so it only
      // gets excluded if NON_TIME_DOMAIN_PATTERN is still being checked per-clause after the
      // clause-splitting change. This is the case the split-by-clause fix could most plausibly
      // have broken by widening the exclusion's scope in the wrong direction.
      expect(looksLikeDirectTimeQuestion('What time is it for my ride?')).toBe(false)
    })

    it('detects a direct time question when the compound clauses are joined by a comma instead of a full stop', () => {
      expect(looksLikeDirectTimeQuestion('What time is it, and should I ride now?')).toBe(true)
    })

    it('detects a direct time question when the compound clauses are joined by a dash instead of a full stop', () => {
      expect(looksLikeDirectTimeQuestion('What time is it - should I ride now?')).toBe(true)
    })

    it('does not treat a mid-word hyphen as a clause break', () => {
      expect(looksLikeDirectTimeQuestion('I did a 5k trail-run today')).toBe(false)
    })

    it('forces the tool-enabled selection for the compound time question via getDirectTimeQuestionSkillSelection', () => {
      const selection = getDirectTimeQuestionSkillSelection([
        { role: 'user', content: 'What time is it? Should I ride now?' }
      ])

      expect(selection).toMatchObject({
        skillIds: ['general_chat'],
        useTools: true,
        usedFallback: false
      })
    })
  })

  describe('getDirectTimeQuestionSkillSelection', () => {
    it('forces tool-enabled general_chat for a direct time question', () => {
      const selection = getDirectTimeQuestionSkillSelection([
        { role: 'user', content: 'What time is it right now?' }
      ])

      expect(selection).toMatchObject({
        skillIds: ['general_chat'],
        useTools: true,
        usedFallback: false
      })
    })

    it('returns null when the latest message is not a direct time question', () => {
      const selection = getDirectTimeQuestionSkillSelection([
        { role: 'user', content: 'How many calories did I burn on my last ride?' }
      ])

      expect(selection).toBeNull()
    })
  })

  describe('classifyChatSkills', () => {
    it('short-circuits the LLM router for a direct time question', async () => {
      const selection = await classifyChatSkills({
        userId: 'user-1',
        turnId: 'turn-time-1',
        messages: [{ role: 'user', content: 'What time is it for me?' }]
      })

      expect(selection).toMatchObject({
        skillIds: ['general_chat'],
        useTools: true,
        usedFallback: false
      })
      expect(generateObjectMock).not.toHaveBeenCalled()
    })
  })

  describe('selectToolsForSkills', () => {
    it('includes get_current_time for a tool-enabled general_chat selection', () => {
      const tools = selectToolsForSkills(
        {
          get_current_time: { name: 'get_current_time' },
          ticket_create: { name: 'ticket_create' }
        },
        ['general_chat'],
        { useTools: true }
      )

      expect(Object.keys(tools)).toEqual(['get_current_time'])
    })

    it('still returns no tools for a plain (non-forced) general_chat turn', () => {
      const tools = selectToolsForSkills(
        {
          get_current_time: { name: 'get_current_time' }
        },
        ['general_chat'],
        { useTools: false }
      )

      expect(tools).toEqual({})
    })
  })

  describe('composeSkillInstructions', () => {
    it('instructs the model to use get_current_time instead of inferring a time', () => {
      const instructions = composeSkillInstructions('Base instruction.', ['general_chat'], {
        useTools: true
      })

      expect(instructions).toContain('get_current_time')
      expect(instructions).toContain('local_formatted')
      expect(instructions).toMatch(/do not infer|never assume UTC/i)
    })

    it('omits the time-tool instruction for a plain general_chat turn', () => {
      const instructions = composeSkillInstructions('Base instruction.', ['general_chat'], {
        useTools: false
      })

      expect(instructions).not.toContain('Time Tool Usage')
    })
  })

  /**
   * Testing classify/select/compose in isolation is not enough: turn-executor.ts
   * pipes the router result through expandSkillSelectionForRequest before tools
   * are selected, and that step used to strip general_chat and empty the
   * selection, silently reducing this fix to a no-op. These tests run the full
   * chain in the same order as server/utils/chat/turn-executor.ts.
   */
  describe('full turn-executor chain (classify -> expand -> select -> compose)', () => {
    const runChain = async (content: string) => {
      const routed = await classifyChatSkills({
        userId: 'user-1',
        turnId: 'turn-chain',
        messages: [{ role: 'user', content }]
      })
      const selection = expandSkillSelectionForRequest(routed, content)
      const tools = selectToolsForSkills(
        {
          get_current_time: { name: 'get_current_time' },
          ticket_create: { name: 'ticket_create' }
        },
        selection.skillIds,
        { useTools: selection.useTools }
      )
      const instructions = composeSkillInstructions('Base instruction.', selection.skillIds, {
        useTools: selection.useTools
      })

      return { selection, tools, instructions }
    }

    it('still exposes get_current_time and the time instruction after expansion', async () => {
      const { selection, tools, instructions } = await runChain('What time is it for me?')

      expect(selection.skillIds).toEqual(['general_chat'])
      expect(selection.useTools).toBe(true)
      expect(Object.keys(tools)).toContain('get_current_time')
      expect(instructions).toContain('Time Tool Usage')
      expect(instructions).toContain('local_formatted')
    })

    it('does not leave the selection empty, which would hand the model zero tools', async () => {
      const { selection, tools } = await runChain('What time is it?')

      expect(selection.skillIds.length).toBeGreaterThan(0)
      expect(Object.keys(tools).length).toBeGreaterThan(0)
    })
  })
})

describe('expandSkillSelectionForRequest', () => {
  it('preserves a deliberate tool-enabled general_chat selection', () => {
    const selection = expandSkillSelectionForRequest(
      {
        skillIds: ['general_chat'],
        confidence: 1,
        useTools: true,
        extractMemories: false
      },
      'What time is it?'
    )

    expect(selection.skillIds).toEqual(['general_chat'])
    expect(selection.useTools).toBe(true)
  })

  it('still adds read-only companion domains for a mixed-intent write request', () => {
    const selection = expandSkillSelectionForRequest(
      {
        skillIds: ['workout_update'],
        confidence: 0.9,
        useTools: true,
        extractMemories: false
      },
      'Update the notes on my ride from yesterday'
    )

    expect(selection.skillIds).toContain('workout_update')
    expect(selection.skillIds).toContain('workout_read')
  })
})

describe('routing by the latest message (CW-1437)', () => {
  const route = (skillIds: string[], useTools = true) =>
    generateObjectMock.mockResolvedValueOnce({
      object: { skillIds, confidence: 0.9, useTools },
      usage: {}
    })
  const classify = (messages: any[]) => classifyChatSkills({ userId: 'user-1', messages })
  const toolNames = async (text: string) => {
    const selection = expandSkillSelectionForRequest(
      await classify([{ role: 'user', content: text }]),
      text
    )
    const all = Object.fromEntries(
      ['get_current_time', 'get_planned_workouts', 'log_hydration_intake'].map((name) => [name, {}])
    )
    return Object.keys(selectToolsForSkills(all, selection.skillIds, selection)).sort()
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(['What time is it? Log 250 ml of water.', 'What time is it and log 250 ml of water'])(
    'keeps the tools for the rest of "%s"',
    async (text) => {
      route(['nutrition'])
      await expect(toolNames(text)).resolves.toEqual(['get_current_time', 'log_hydration_intake'])
    }
  )

  it.each([
    [['planning_read'], true, ['get_current_time', 'get_planned_workouts']],
    [['general_chat'], false, ['get_current_time']]
  ])('keeps the clock when the router chooses %s', async (skillIds, useTools, expected) => {
    route(skillIds, useTools)
    await expect(toolNames('What time is it? Should I ride now?')).resolves.toEqual(expected)
  })

  it.each(['Hey coach, what time is it right now?', 'Quelle heure est-il ?', '¿Qué hora es?'])(
    'answers "%s" without the router',
    async (text) => {
      await expect(toolNames(text)).resolves.toEqual(['get_current_time'])
      expect(generateObjectMock).not.toHaveBeenCalled()
    }
  )

  it('does not answer an older question when the new message is only a photo', async () => {
    route(['nutrition'])
    const selection = await classify([
      { role: 'user', content: 'What time is it?' },
      { role: 'assistant', content: 'It is 12:00.' },
      { role: 'user', content: '', parts: [{ type: 'file', mediaType: 'image/jpeg', url: 'x' }] }
    ])

    expect(selection.skillIds).toEqual(['nutrition'])
    expect(generateObjectMock.mock.calls[0]![0].prompt).toContain(
      'Latest user message:\n(no text)\nAttached files: image/jpeg'
    )
  })

  describe('a question while an action waits for approval (CW-1543)', () => {
    const ask = (content: string) => [
      {
        role: 'assistant',
        metadata: {
          pendingApprovals: [{ toolName: 'reschedule_planned_workout', toolCallId: 'c' }]
        }
      },
      { role: 'user', content, metadata: { replyNote: 'Reply to the morning ride' } }
    ]

    it('gets its own tools beside those of the action', async () => {
      route(['nutrition'])
      const { skillIds, useTools } = await classify(ask('Where is my lunch from yesterday?'))

      expect(skillIds).toEqual(expect.arrayContaining(['nutrition', 'planning_write']))
      expect(skillIds).not.toContain('support')
      expect(useTools).toBe(true)
    })

    it('tells the router about the action and the quoted message', async () => {
      route(['planning_write'])
      await classify(ask('Make it shorter'))

      const { prompt } = generateObjectMock.mock.calls[0]![0]
      expect(prompt).toContain('Prepared, not approved yet: reschedule_planned_workout')
      expect(prompt).toContain('Reply to the morning ride')
    })

    it('stays with the action when the athlete names the button', async () => {
      const selection = await classify(ask('Where is the approve button?'))

      expect(selection.source).toBe('pending_approval')
      expect(generateObjectMock).not.toHaveBeenCalled()
    })
  })

  describe('after a prepared action', () => {
    const history = (answer?: any) => [
      {
        role: 'assistant',
        metadata: { pendingApprovals: [{ toolName: 'update_workout_notes', toolCallId: 'c1' }] },
        parts: [
          { type: 'tool-update_workout_notes', toolCallId: 'c1', state: 'approval-requested' }
        ]
      },
      ...(answer ? [{ role: 'tool', parts: [{ toolCallId: 'c1', ...answer }] }] : []),
      { role: 'user', content: 'My breakfast is missing. Log an apple for breakfast today.' }
    ]

    it.each([
      ['approved', { type: 'tool-approval-response', approved: true }],
      ['denied', { type: 'tool-approval-response', approved: false }],
      ['carried out', { type: 'tool-result', result: { success: true } }]
    ])('leaves the next message to the router once it was %s', async (_name, answer) => {
      route(['nutrition'])
      expect((await classify(history(answer))).skillIds).toEqual(['nutrition'])
    })

    it.each([
      ['open', undefined],
      ['refused', { type: 'tool-result', result: { success: false } }]
    ])('keeps its tools while it is %s', async (_name, answer) => {
      expect((await classify(history(answer))).source).toBe('pending_approval')
    })
  })
})

describe('whole training weeks', () => {
  const all = Object.fromEntries(
    ['generate_training_week', 'get_generation_status', 'resolve_temporal_reference'].map(
      (name) => [name, {}]
    )
  )

  it('offers their generation to changes only, and the status to every planning question', () => {
    const names = (skillId: 'planning_write' | 'planning_read') =>
      Object.keys(selectToolsForSkills(all, [skillId], { useTools: true }))
    expect(names('planning_write')).toEqual(Object.keys(all))
    expect(names('planning_read')).toEqual(['get_generation_status', 'resolve_temporal_reference'])
  })

  it.each([true, false])('explains them with approvals set to %s', (aiRequireToolApproval) => {
    const text = composeSkillInstructions('BASE', ['planning_write'], {
      useTools: true,
      aiRequireToolApproval,
      approvalToolNames: ['generate_training_week']
    })
    expect(text).toMatch(/whole week .*`generate_training_week`, never a series/)
    expect(text).toMatch(/lighter, .*`update_training_week` changes only the target/)
    expect(text).toMatch(/cannot create a new training plan.*`\/plan`/)
  })
})
