import { describe, expect, it } from 'vitest'
import {
  buildChatScrollSignature,
  showFailedTurns,
  areMessageListsEquivalent,
  hasVisibleAssistantArtifacts,
  shouldHideAssistantBubble,
  shouldShowAssistantStatusRow
} from '../../../app/utils/chat-message-state'

describe('chat message state helpers', () => {
  it('hides blank failed assistant drafts when explicitly marked', () => {
    const message = {
      role: 'assistant',
      content: ' ',
      parts: [],
      metadata: {
        turnStatus: 'INTERRUPTED',
        hiddenBecauseEmptyFailure: true
      }
    }

    expect(shouldHideAssistantBubble(message)).toBe(true)
    expect(shouldShowAssistantStatusRow(message)).toBe(true)
  })

  it('does not hide interrupted assistant messages with tool approvals', () => {
    const message = {
      role: 'assistant',
      content: ' ',
      parts: [],
      metadata: {
        turnStatus: 'INTERRUPTED',
        hiddenBecauseEmptyFailure: true,
        toolApprovals: [
          {
            approvalId: 'approval-1',
            toolCallId: 'tool-1',
            name: 'ticket_update'
          }
        ]
      }
    }

    expect(hasVisibleAssistantArtifacts(message)).toBe(true)
    expect(shouldHideAssistantBubble(message)).toBe(false)
  })

  it('keeps active hidden drafts hidden until visible output arrives', () => {
    const hiddenDraft = {
      role: 'assistant',
      content: ' ',
      parts: [],
      metadata: {
        turnStatus: 'RUNNING',
        hideUntilContent: true
      }
    }
    const visibleDraft = {
      ...hiddenDraft,
      content: 'Working on it',
      parts: [{ type: 'text', text: 'Working on it' }]
    }

    expect(shouldHideAssistantBubble(hiddenDraft)).toBe(true)
    expect(shouldHideAssistantBubble(visibleDraft)).toBe(false)
  })
})

describe('areMessageListsEquivalent', () => {
  const messages = (url: string) => [
    { id: 'm1', role: 'user', content: 'Look', parts: [{ type: 'file', url }], metadata: {} }
  ]

  it('tells apart messages whose file address changed', () => {
    expect(areMessageListsEquivalent(messages('a?s=1'), messages('a?s=1'))).toBe(true)
    expect(areMessageListsEquivalent(messages('a?s=1'), messages('a?s=2'))).toBe(false)
  })
})

describe('turns that failed before they had an answer', () => {
  const question = (metadata: object, id = 'q1') => ({
    id,
    role: 'user',
    createdAt: new Date('2026-01-01T10:00:00Z'),
    metadata: { turnId: 't1', turnStatus: 'FAILED', turnFailureReason: 'No quota', ...metadata }
  })

  it.each(['user', 'tool'])('shows the failure after a %s message', (role) => {
    const [first, failure, ...rest] = showFailedTurns([{ ...question({}), role }])

    expect(first.id).toBe('q1')
    expect(failure.metadata).toMatchObject({ turnId: 't1', turnFailureReason: 'No quota' })
    expect(shouldShowAssistantStatusRow(failure)).toBe(true)
    expect(shouldHideAssistantBubble(failure)).toBe(true)
    expect(rest).toEqual([])
    // The message list shows only messages with parts.
    expect(failure.parts).toHaveLength(1)
  })

  it('shows one failure for a turn with several messages', () => {
    const messages = [question({}), { ...question({}, 'q2'), role: 'tool' }]
    expect(showFailedTurns(messages)).toHaveLength(3)
  })

  it('keeps the failure of an empty answer in the list', () => {
    const answer = {
      ...question({ hiddenBecauseEmptyFailure: true }),
      role: 'assistant',
      parts: []
    }
    const [shown] = showFailedTurns([answer])
    expect(shown.parts).toHaveLength(1)
    expect(shouldHideAssistantBubble(shown)).toBe(true)
  })

  it.each([
    ['is still running', [question({ turnStatus: 'RUNNING' })]],
    ['has an answer', [question({}), { id: 'a1', role: 'assistant', metadata: { turnId: 't1' } }]],
    [
      'was retried',
      [question({}), question({ turnId: 't2', turnStatus: 'QUEUED', retriedFromMessageId: 'q1' })]
    ]
  ])('adds nothing for a turn that %s', (_name, messages) => {
    expect(showFailedTurns(messages)).toEqual(messages)
  })
})

describe('buildChatScrollSignature', () => {
  it('changes when streamed text length, message count, status, or tool state changes', () => {
    const empty = buildChatScrollSignature([], 'ready', false)
    const streaming = buildChatScrollSignature(
      [{ id: 'm1', role: 'assistant', content: 'Hi', parts: [{ type: 'text', text: 'Hi' }] }],
      'streaming',
      true
    )
    const moreText = buildChatScrollSignature(
      [
        {
          id: 'm1',
          role: 'assistant',
          content: 'Hi there',
          parts: [{ type: 'text', text: 'Hi there' }]
        }
      ],
      'streaming',
      true
    )
    const withTool = buildChatScrollSignature(
      [
        {
          id: 'm1',
          role: 'assistant',
          content: 'Hi there',
          parts: [
            { type: 'text', text: 'Hi there' },
            { type: 'tool-create_chart', state: 'output-available', toolCallId: 'tc1' }
          ],
          metadata: { turnStatus: 'COMPLETED', toolCalls: [{}], toolResults: [{}] }
        }
      ],
      'ready',
      false
    )

    expect(new Set([empty, streaming, moreText, withTool]).size).toBe(4)
  })
})
