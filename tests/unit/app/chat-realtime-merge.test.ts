import { describe, expect, it } from 'vitest'
import {
  applyChatTextDelta,
  applyChatTurnStatus,
  hasActiveChatTurn,
  mergeLoadedMessages,
  mergeRealtimeMessage
} from '../../../app/utils/chat-realtime-merge'

const answer = (content: string, turnStatus: string, metadata = {}, parts: any[] = []) => ({
  id: 'answer',
  role: 'assistant',
  content,
  parts: [...parts, { type: 'text', text: content }],
  metadata: { turnId: 'turn-1', turnStatus, runId: 'run-1', ...metadata }
})
const question = (id: string, turnStatus?: string, turnId = 'turn-1') => ({
  id,
  role: 'user',
  content: 'Hello',
  parts: [],
  metadata: turnStatus ? { turnId, turnStatus } : {}
})
const delta = (textDelta: string, textLength?: number, runId = 'run-1') => ({
  turnId: 'turn-1',
  messageId: 'answer',
  textDelta,
  textLength,
  runId
})

describe('mergeRealtimeMessage', () => {
  it('takes the finished answer, also when it is shorter than the streamed text', () => {
    const finished = answer('Saved.', 'COMPLETED')
    expect(mergeRealtimeMessage(answer('A longer streamed text', 'STREAMING'), finished)).toBe(
      finished
    )
  })

  it('keeps the finished answer when an older copy arrives', () => {
    const finished = answer('Rest today.', 'COMPLETED')
    expect(mergeRealtimeMessage(finished, answer('Rest', 'STREAMING'))).toBe(finished)
  })

  it('keeps the longer text of an answer that is still coming, and takes the new tool calls', () => {
    const tool = { type: 'tool-get_workouts', toolCallId: 'call-1', state: 'output-available' }
    const merged = mergeRealtimeMessage(
      answer('Rest today.', 'STREAMING'),
      answer('Rest', 'WAITING_FOR_TOOLS', {}, [tool])
    )
    expect(merged.content).toBe('Rest today.')
    expect(merged.parts).toEqual([tool, { type: 'text', text: 'Rest today.' }])
  })

  it('starts over when the server starts the answer again', () => {
    const restarted = answer(' ', 'RUNNING', { runId: 'run-2' })
    expect(mergeRealtimeMessage(answer('Half an ans', 'STREAMING'), restarted)).toBe(restarted)
    expect(mergeRealtimeMessage(answer('Half', 'INTERRUPTED'), restarted)).toBe(restarted)
  })
})

describe('applyChatTextDelta', () => {
  const text = (messages: any[]) => messages.at(-1)!.content

  it('adds a piece, and creates the answer for the first one', () => {
    const first = applyChatTextDelta([], delta('Rest', 4))
    expect(text(first)).toBe('Rest')
    expect(text(applyChatTextDelta(first, delta(' today.', 11)))).toBe('Rest today.')
  })

  it('does not repeat text that a reload already brought', () => {
    const messages = [answer('Rest today.', 'STREAMING')]
    expect(applyChatTextDelta(messages, delta(' today.', 11))).toBe(messages)
    expect(text(applyChatTextDelta(messages, delta(' today. Sleep.', 18)))).toBe(
      'Rest today. Sleep.'
    )
  })

  it('waits for the full message when a piece is missing', () => {
    const messages = [answer('Rest', 'STREAMING')]
    expect(applyChatTextDelta(messages, delta('Sleep.', 18))).toBe(messages)
  })

  it('does not reopen a finished answer', () => {
    const messages = [answer('Rest today.', 'COMPLETED')]
    expect(applyChatTextDelta(messages, delta(' More', 16))).toBe(messages)
  })

  it('replaces the text when another run writes the answer', () => {
    const messages = [answer('Half an ans', 'STREAMING')]
    expect(text(applyChatTextDelta(messages, delta('New', 3, 'run-2')))).toBe('New')
  })

  it('still adds pieces of a server that sends no length', () => {
    const messages = [answer('Rest', 'STREAMING')]
    expect(text(applyChatTextDelta(messages, delta(' today.')))).toBe('Rest today.')
  })
})

describe('hasActiveChatTurn', () => {
  it('counts a question that has no answer yet, after older answers', () => {
    const older = { ...answer('Old', 'COMPLETED'), id: 'old' }
    expect(hasActiveChatTurn([question('q1', 'COMPLETED'), older])).toBe(false)
    expect(
      hasActiveChatTurn([question('q1', 'COMPLETED'), older, question('q2', 'QUEUED', 'turn-2')])
    ).toBe(true)
  })

  it('goes by the finished answer when the question still has the old status', () => {
    expect(hasActiveChatTurn([question('q1', 'QUEUED'), answer('Done', 'COMPLETED')])).toBe(false)
  })

  it('ends with a turn that failed without an answer', () => {
    const failed = applyChatTurnStatus([question('q1', 'QUEUED')], 'turn-1', 'FAILED')
    expect(hasActiveChatTurn(failed)).toBe(false)
  })
})

describe('mergeLoadedMessages', () => {
  it('keeps a message that is on its way and drops one that was removed', () => {
    const messages = [question('removed'), question('sending')]
    const merged = mergeLoadedMessages(messages, [question('q1')], ({ id }) => id === 'sending')
    expect(merged.map(({ id }) => id)).toEqual(['q1', 'sending'])
  })
})
