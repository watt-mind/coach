import { describe, expect, it } from 'vitest'
import { transformHistoryToCoreMessages } from '../../../../../server/utils/ai-history'
import { normalizeCoreMessagesForGemini } from '../../../../../server/utils/chat/core-message-normalizer'
import { addDraftNotes, addMessageDates } from '../../../../../server/utils/chat/history-notes'

const user = (text: string, createdAt?: string) => ({
  role: 'user',
  createdAt,
  parts: [{ type: 'text', text }]
})
const draft = (id: string, input: any) => ({
  role: 'assistant',
  parts: [
    {
      type: 'tool-create_planned_workout',
      toolCallId: id,
      state: 'approval-requested',
      input,
      approval: { id }
    }
  ]
})
const texts = (messages: any[]) => messages.map(({ parts }) => parts.map((part: any) => part.text))

describe('addDraftNotes (CW-1543)', () => {
  it('gives a reply in words what was prepared, as not carried out', async () => {
    const messages = addDraftNotes([
      user('Build intervals'),
      draft('c1', { title: '5 x 3 min' }),
      user('Make the last interval shorter')
    ])
    const core = normalizeCoreMessagesForGemini(await transformHistoryToCoreMessages(messages))

    expect(core.at(-1).content).toContain('Make the last interval shorter')
    expect(core.at(-1).content).toContain('create_planned_workout {"title":"5 x 3 min"}')
    expect(core.at(-1).content).toContain('NOT carried out')
    // The provider refuses a call without a result.
    expect(JSON.stringify(core)).not.toContain('tool-call')
  })

  it('leaves out an answered draft, keeps the open one beside it and limits the length', () => {
    const [, , , , reply] = addDraftNotes([
      draft('done', { title: 'Done' }),
      draft('open', { title: 'Open', notes: 'x'.repeat(20_000) }),
      { role: 'tool', parts: [{ type: 'tool-result', toolCallId: 'done', result: {} }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'Created.' }] },
      user('Shorter please')
    ])

    expect(reply.parts[1].text).toContain('"Open"')
    expect(reply.parts[1].text).not.toContain('"Done"')
    expect(reply.parts[1].text.length).toBeLessThan(3_300)
  })

  it('changes nothing without an open draft', () => {
    const messages = [user('Hi'), { role: 'assistant', parts: [] }, user('Thanks')]
    expect(addDraftNotes(messages)).toEqual(messages)
  })
})

describe('addMessageDates (CW-1543)', () => {
  const now = new Date('2026-12-22T12:00:00Z')

  it('dates the first message of each earlier day in the zone of the athlete', () => {
    const messages = [
      user('I got ill yesterday', '2026-11-30T23:30:00Z'),
      user('Still ill', '2026-12-01T08:00:00Z'),
      user('How much have I ridden since then?', '2026-12-22T11:00:00Z')
    ]

    expect(texts(addMessageDates(messages, 'Europe/Budapest', now))).toEqual([
      ['[Sent Tue 2026-12-01] I got ill yesterday'],
      ['Still ill'],
      ['[Sent Tue 2026-12-22] How much have I ridden since then?']
    ])
    expect(messages[0]!.parts[0]!.text).toBe('I got ill yesterday')
  })

  it('leaves a conversation of today alone', () => {
    const messages = [user('Hi', '2026-12-22T09:00:00Z'), user('No date')]
    expect(addMessageDates(messages, 'UTC', now)).toEqual(messages)
  })

  it('reads the same after another message', () => {
    const messages = [user('One', '2026-12-01T09:00:00Z'), user('Two', '2026-12-22T09:00:00Z')]
    const next = [...messages, user('Three', '2026-12-22T10:00:00Z')]

    expect(addMessageDates(next, 'UTC', now).slice(0, 2)).toEqual(
      addMessageDates(messages, 'UTC', now)
    )
  })
})
