import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useQuickChat } from '../../../../app/composables/useQuickChat'

describe('useQuickChat (CW-1270)', () => {
  const fetchMock = vi.fn()
  let answers: any[][]

  beforeEach(() => {
    vi.useFakeTimers()
    answers = []
    fetchMock.mockReset().mockImplementation(async (url: string, options: any = {}) => {
      if (url === '/api/chat/rooms') return { roomId: 'room-1' }
      if (options.method === 'POST') return ''
      const question = fetchMock.mock.calls.findLast(([, o]) => o?.body)![1].body.messages[0]
      return [question, ...(answers.shift() ?? [])]
    })
    vi.stubGlobal('$fetch', fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const start = () => effectScope().run(() => useQuickChat())!

  it('shows the answer that the server writes in the background', async () => {
    answers = [
      [],
      [{ id: 'a1', role: 'assistant', content: 'You', metadata: { turnStatus: 'STREAMING' } }],
      [
        { id: 'a1', role: 'assistant', content: 'You did', metadata: { turnStatus: 'COMPLETED' } },
        { id: 't1', role: 'tool', content: '', parts: [] }
      ]
    ]
    const chat = start()
    const sent = chat.send('How was my week?')
    expect(chat.messages.value).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(chat.messages.value[1].content).toBe('You')
    expect(chat.isAnswering.value).toBe(true)
    await vi.advanceTimersByTimeAsync(1500)
    await sent
    expect(chat.messages.value[1].content).toBe('You did')
    expect(chat.messages.value).toHaveLength(2)
    expect(chat.isAnswering.value).toBe(false)
    const calls = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetchMock).toHaveBeenCalledTimes(calls)
  })

  it('takes a refused question back and reports the error', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/chat/rooms') return { roomId: 'room-1' }
      throw new Error('Quota exceeded')
    })
    const chat = start()
    await expect(chat.send('Hello')).rejects.toThrow('Quota exceeded')
    expect(chat.messages.value).toEqual([])
    expect(chat.isAnswering.value).toBe(false)
  })

  it('reports an answer that failed without a visible message', async () => {
    fetchMock.mockImplementation(async (url: string, options: any = {}) => {
      if (url === '/api/chat/rooms') return { roomId: 'room-1' }
      if (options.method === 'POST') return ''
      const question = fetchMock.mock.calls.findLast(([, o]) => o?.body)![1].body.messages[0]
      const metadata = { turnId: 't', turnStatus: 'FAILED', turnFailureReason: 'Limit reached' }
      const draft = { ...metadata, hideUntilContent: true, hiddenBecauseEmptyFailure: true }
      return [
        { ...question, metadata },
        { id: 'a1', role: 'assistant', content: '', parts: [], metadata: draft }
      ]
    })
    const chat = start()
    const sent = expect(chat.send('Hello')).rejects.toThrow('Limit reached')
    await vi.advanceTimersByTimeAsync(1500)
    await sent
    expect(chat.messages.value).toEqual([])
  })

  it('stops asking once the chat is closed', async () => {
    const chat = start()
    const sent = chat.send('Hello')
    await vi.advanceTimersByTimeAsync(1500)
    chat.reset()
    const calls = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    await sent
    expect(fetchMock).toHaveBeenCalledTimes(calls)
    expect(chat.messages.value).toEqual([])
  })

  it('tells when the answer waits for an approval (CW-1411)', async () => {
    const parts = [{ type: 'tool-update_workout', toolCallId: 'c', state: 'approval-requested' }]
    answers = [
      [{ id: 'a1', role: 'assistant', content: '', parts, metadata: { turnStatus: 'COMPLETED' } }]
    ]
    const chat = start()
    const sent = chat.send('Rename my ride')
    expect(chat.needsApproval.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1500)
    await sent
    expect(chat.needsApproval.value).toBe(true)
  })
})
