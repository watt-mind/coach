import { describe, expect, it } from 'vitest'
import {
  boundMessagesForModel,
  compactOldToolResults
} from '../../../../../server/utils/chat/history'

describe('compactOldToolResults', () => {
  const bigPayload = {
    success: true,
    count: 50,
    workouts: Array.from({ length: 50 }, (_, i) => ({
      id: `w-${i}`,
      title: `Workout ${i} with a long description to push past the compaction threshold`,
      notes: 'x'.repeat(80)
    }))
  }

  it('compacts oversized tool-result payloads from older turns while keeping the last 2 exchanges intact', () => {
    const messages = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'First question' }] },
      {
        id: 't1',
        role: 'tool',
        parts: [
          {
            type: 'tool-result',
            toolCallId: 'call-1',
            toolName: 'get_recent_workouts',
            result: bigPayload
          }
        ]
      },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'First answer' }] },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Second question' }] },
      {
        id: 't2',
        role: 'tool',
        parts: [
          {
            type: 'tool-result',
            toolCallId: 'call-2',
            toolName: 'get_recent_workouts',
            result: bigPayload
          }
        ]
      },
      { id: 'a2', role: 'assistant', parts: [{ type: 'text', text: 'Second answer' }] },
      { id: 'u3', role: 'user', parts: [{ type: 'text', text: 'Third question' }] }
    ]

    const compacted = compactOldToolResults(messages)

    expect(compacted[1].parts[0].result).toMatchObject({
      _compacted: true,
      toolName: 'get_recent_workouts',
      success: true,
      count: 50,
      arrayCounts: { workouts: 50 }
    })
    expect(compacted[4].parts[0].result).toEqual(bigPayload)
    expect(compacted.map((m) => m.id)).toEqual(['u1', 't1', 'a1', 'u2', 't2', 'a2', 'u3'])
  })

  it('never compacts approval-requested or tool-approval-response parts', () => {
    const messages = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create plan' }] },
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-create_planned_workout',
            toolCallId: 'call-approve',
            state: 'approval-requested',
            input: { big: 'x'.repeat(2000) }
          }
        ]
      },
      {
        id: 't1',
        role: 'tool',
        parts: [
          {
            type: 'tool-approval-response',
            toolCallId: 'call-approve',
            approved: true,
            reason: 'x'.repeat(2000)
          }
        ]
      },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Next' }] },
      { id: 'u3', role: 'user', parts: [{ type: 'text', text: 'Latest' }] }
    ]

    const compacted = boundMessagesForModel(messages)

    expect(compacted[1].parts[0]).toEqual(messages[1]!.parts[0])
    expect(compacted[2].parts[0]).toEqual(messages[2]!.parts[0])
  })
})

describe('boundMessagesForModel with the payloads repeated in the metadata', () => {
  it('keeps the older conversation once the large result is compacted', () => {
    const result = { samples: 'x'.repeat(130_000) }
    const say = (id: string, role: string) => ({
      id,
      role,
      parts: [{ type: 'text', text: id }]
    })
    const messages = [
      say('u1', 'user'),
      {
        id: 'a1',
        role: 'assistant',
        parts: [{ type: 'tool-get_workout_streams', state: 'output-available', output: result }],
        metadata: { toolCalls: [{ name: 'get_workout_streams', response: result }] }
      },
      {
        id: 't1',
        role: 'tool',
        parts: [{ type: 'tool-result', toolName: 'get_workout_streams', result }],
        metadata: { toolResponse: [{ result }], senderId: 'system_tool' }
      },
      say('u2', 'user'),
      say('a2', 'assistant'),
      say('u3', 'user')
    ]

    const bounded = boundMessagesForModel(messages)

    expect(bounded.map((message) => message.id)).toEqual(['u1', 'a1', 't1', 'u2', 'a2', 'u3'])
    expect(bounded[2].metadata).toEqual({ senderId: 'system_tool' })
  })
})
