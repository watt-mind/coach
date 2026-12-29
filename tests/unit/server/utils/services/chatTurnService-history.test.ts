import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatTurnService } from '../../../../../server/utils/services/chatTurnService'

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { chatMessage: { findMany: mocks.findMany }, $queryRaw: async () => [] }
}))
vi.mock('@sentry/nuxt', () => ({ captureMessage: vi.fn() }))

const turn = (id: string, status: string) => ({
  id: `turn-${id}`,
  userMessageId: `user-${id}`,
  status,
  metadata: {}
})

let clock = 0
const message = (id: string, senderId: string, content: string, turnRow: any, metadata = {}) => ({
  id,
  senderId,
  content,
  files: null,
  turnId: turnRow?.id ?? null,
  turn: turnRow,
  metadata,
  createdAt: new Date(Date.UTC(2026, 0, 1, 10, 0, clock++))
})

const toolResponse = [
  {
    type: 'tool-result',
    toolCallId: 'call-a',
    toolName: 'create_planned_workout',
    result: { workout_id: 'workout-1' }
  }
]

/** Turn A answers while B and C are already queued, so its tool result is saved after both. */
function buildRoom(statusA: string, statusB: string, statusC: string) {
  const a = turn('a', statusA)
  const b = turn('b', statusB)
  const c = turn('c', statusC)
  return [
    message('legacy', 'user-1', 'Hello', null),
    message('user-a', 'user-1', 'Create a workout', a),
    message('answer-a', 'ai_agent', 'Created it.', a, {
      toolCalls: [{ toolCallId: 'call-a', name: 'create_planned_workout', args: {} }]
    }),
    message('user-b', 'user-1', 'Move that workout to Friday', b),
    message('user-c', 'user-1', 'Thanks', c),
    message('tool-a', 'system_tool', '', a, { toolResponse }),
    message('draft-b', 'ai_agent', ' ', b)
  ]
}

const savedRequest = {
  messages: [{ id: 'user-b', role: 'user', content: 'Move that workout to Friday', saved: true }],
  files: [{ url: 'https://files.test/b.png', mediaType: 'image/png' }],
  replyMessage: { _id: 'answer-0' },
  lastMessageId: 'user-b',
  content: 'Move that workout to Friday',
  coachingContext: { actorUserId: 'coach-1', isCoaching: true }
}

const queuedTurn = (request: any) => ({
  roomId: 'room-1',
  userMessageId: 'user-b',
  metadata: { request }
})

const ids = (request: any) => request.messages.map((entry: any) => entry.id)

describe('chat turn execution history', () => {
  beforeEach(() => {
    clock = 0
    mocks.findMany.mockReset()
  })

  it('adds the finished preceding turn and leaves out later ones', async () => {
    mocks.findMany.mockResolvedValue(buildRoom('COMPLETED', 'RECEIVED', 'QUEUED'))

    const request: any = await chatTurnService.resolveExecutionRequest(queuedTurn(savedRequest))

    expect(ids(request)).toEqual(['legacy', 'user-a', 'answer-a', 'tool-a', 'user-b'])
    expect(request.messages[3].parts).toEqual(toolResponse)
    expect(request).toEqual({
      ...savedRequest,
      messages: [...request.messages.slice(0, -1), savedRequest.messages[0]],
      historyResolvedAt: expect.any(String)
    })
  })

  it('leaves out a later turn that has already finished', async () => {
    mocks.findMany.mockResolvedValue(buildRoom('COMPLETED', 'RECEIVED', 'COMPLETED'))

    const request = await chatTurnService.resolveExecutionRequest(queuedTurn(savedRequest))

    expect(ids(request)).toEqual(['legacy', 'user-a', 'answer-a', 'tool-a', 'user-b'])
  })

  it('still leaves out an empty failed answer', async () => {
    const room = buildRoom('FAILED', 'RECEIVED', 'QUEUED').filter(({ id }) => id !== 'tool-a')
    const answer = room.find(({ id }) => id === 'answer-a')!
    answer.content = ' '
    answer.metadata = { hiddenBecauseEmptyFailure: true }
    mocks.findMany.mockResolvedValue(room)

    const request = await chatTurnService.resolveExecutionRequest(queuedTurn(savedRequest))

    expect(ids(request)).toEqual(['legacy', 'user-a', 'user-b'])
  })

  it('keeps the history of the first attempt when the turn is recovered', async () => {
    const recovered = queuedTurn({ ...savedRequest, historyResolvedAt: '2026-01-01T10:00:00Z' })

    await expect(chatTurnService.resolveExecutionRequest(recovered)).resolves.toBeNull()
    expect(mocks.findMany).not.toHaveBeenCalled()
  })

  it('falls back to the saved history when the triggering message is gone', async () => {
    mocks.findMany.mockResolvedValue(
      buildRoom('COMPLETED', 'RECEIVED', 'QUEUED').filter(({ id }) => id !== 'user-b')
    )

    await expect(
      chatTurnService.resolveExecutionRequest(queuedTurn(savedRequest))
    ).resolves.toBeNull()
  })

  it('bounds the room history query to the recent tail and restores chronological order', async () => {
    const descendingRoom = [...buildRoom('COMPLETED', 'RECEIVED', 'QUEUED')].reverse()
    mocks.findMany.mockResolvedValue(descendingRoom)

    const request: any = await chatTurnService.resolveExecutionRequest(queuedTurn(savedRequest))

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { roomId: 'room-1' },
        orderBy: { createdAt: 'desc' },
        take: 100
      })
    )
    expect(ids(request)).toEqual(['legacy', 'user-a', 'answer-a', 'tool-a', 'user-b'])
  })

  describe('retried questions (CW-1411)', () => {
    const image = [{ url: 'https://files.test/a.png', mediaType: 'image/png' }]
    const attempt = (id: string, from: string | null, status: string, answer: any = {}) => {
      const row = turn(id, status)
      const metadata = from ? { retriedFromMessageId: `user-${from}` } : {}
      return [
        { ...message(`user-${id}`, 'user-1', 'Log 500 ml', row, metadata), files: image },
        message(`answer-${id}`, 'ai_agent', answer.content ?? ' ', row, answer.metadata)
      ]
    }
    const build = (room: any[], trigger: string) => {
      mocks.findMany.mockResolvedValue(room)
      return chatTurnService.buildStableRequestMessages('room-1', trigger)
    }

    it('gives the model a question once, however often it was retried', async () => {
      const room = [
        ...attempt('a', null, 'FAILED', { content: 'Half an ans' }),
        ...attempt('b', 'a', 'FAILED'),
        ...attempt('c', 'a', 'FAILED'),
        ...attempt('d', 'c', 'QUEUED')
      ]

      expect(ids({ messages: await build(room, 'user-d') })).toEqual(['user-d'])
    })

    it('keeps leaving the failed attempts out of later questions', async () => {
      const room = [
        ...attempt('a', null, 'FAILED'),
        ...attempt('b', 'a', 'COMPLETED', { content: 'Done.' }),
        ...attempt('c', null, 'QUEUED')
      ]

      expect(ids({ messages: await build(room, 'user-c') })).toEqual([
        'user-b',
        'answer-b',
        'user-c'
      ])
    })

    it('keeps an attempt that called a changing tool, without its images', async () => {
      const metadata = { toolCalls: [{ toolCallId: 'x', name: 'log_hydration_intake' }] }
      const room = [...attempt('a', null, 'FAILED', { metadata }), ...attempt('b', 'a', 'QUEUED')]

      const messages = await build(room, 'user-b')

      expect(ids({ messages })).toEqual(['user-a', 'answer-a', 'user-b'])
      expect(messages[0].parts).toEqual([{ type: 'text', text: 'Log 500 ml' }])
      expect(messages[2].parts).toContainEqual(expect.objectContaining({ type: 'file' }))
    })
  })

  it('tells the model which message the athlete replies to (CW-1543)', async () => {
    const answer = message('answer-a', 'ai_agent', 'Your Morning Ride was easy.', null, {
      toolCalls: [
        {
          name: 'get_recent_workouts',
          args: {},
          response: {
            workouts: [
              { id: 'ride-1', title: 'Morning Ride', date: '2026-01-01' },
              { id: 'run-1', title: 'Evening Run', date: '2026-01-01' }
            ]
          }
        }
      ]
    })
    const reply = {
      ...message('user-b', 'user-1', 'Make it shorter', turn('b', 'QUEUED')),
      replyToId: 'answer-a'
    }
    const notes = async () => {
      const last = (await chatTurnService.buildStableRequestMessages('room-1', 'user-b')).at(-1)
      expect(last.content).toBe('Make it shorter')
      return last.parts[1].text
    }

    mocks.findMany.mockResolvedValueOnce([reply, answer])
    const note = await notes()
    expect(note).toContain('Your Morning Ride was easy.')
    expect(note).toContain('ride-1')
    expect(note).not.toContain('run-1')

    // A long and old message is read separately, only from this room.
    mocks.findMany
      .mockResolvedValueOnce([reply])
      .mockResolvedValueOnce([{ ...answer, content: 'x'.repeat(5_000), metadata: {} }])
    expect((await notes()).length).toBeLessThan(900)
    expect(mocks.findMany.mock.lastCall![0].where).toEqual({
      roomId: 'room-1',
      id: { in: ['answer-a'] }
    })
  })

  it('tells the model what the answer before an edit has saved (CW-1411)', async () => {
    const keptChanges = [
      { toolName: 'log_hydration_intake', args: { volume_ml: 500 }, result: { id: 'drink-1' } }
    ]
    mocks.findMany.mockResolvedValue([
      message('user-a', 'user-1', 'Log 750 ml', turn('a', 'QUEUED'), { keptChanges })
    ])

    const [question] = await chatTurnService.buildStableRequestMessages('room-1', 'user-a')

    expect(question.content).toBe('Log 750 ml')
    expect(question.parts).toHaveLength(2)
    expect(question.parts[1].text).toContain('log_hydration_intake with {"volume_ml":500}: saved')
    expect(question.parts[1].text).toContain('drink-1')
    expect(question.metadata).not.toHaveProperty('keptChanges')
    expect(question.metadata.keptAdditions).toEqual(['log_hydration_intake'])
  })
})
