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
})
