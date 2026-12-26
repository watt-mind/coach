import { beforeEach, describe, expect, it, vi } from 'vitest'

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    chatMessage: {
      findMany: vi.fn(),
      findFirst: vi.fn()
    },
    chatTurnToolExecution: { findMany: vi.fn() }
  }
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

const {
  buildCanonicalApprovalResponse,
  denyCancelledApproval,
  findExistingApprovalResponseMessage
} = await import('../../../../../server/utils/chat/approval-continuation')

describe('findExistingApprovalResponseMessage', () => {
  const stored = (part: any) =>
    prismaMock.chatMessage.findMany.mockResolvedValue([
      { id: 'tool-1', turnId: 'turn-2', metadata: { toolResponse: [part] } }
    ])
  const find = () => findExistingApprovalResponseMessage('room-1', 'call-1')

  it('recognizes an approved action after its result replaced the approval', async () => {
    stored({ type: 'tool-result', toolCallId: 'call-1', result: { success: true } })
    await expect(find()).resolves.toMatchObject({ id: 'tool-1' })
  })

  it.each([
    ['nothing ran', [], null],
    ['only a lookup ran', [{ toolName: 'get_nutrition_log' }], null],
    ['the change may be saved', [{ toolName: 'create_planned_workout' }], { id: 'tool-1' }]
  ])('checks the action of a failed turn: %s', async (_name, executions, expected) => {
    prismaMock.chatMessage.findMany.mockResolvedValue([
      {
        id: 'tool-1',
        turnId: 'turn-2',
        turn: { status: 'FAILED' },
        metadata: {
          toolResponse: [{ type: 'tool-approval-response', toolCallId: 'call-1', approved: true }]
        }
      }
    ])
    prismaMock.chatTurnToolExecution.findMany.mockResolvedValue(executions)

    const found = await find()
    if (expected) expect(found).toMatchObject(expected)
    else expect(found).toBeNull()
  })

  it.each([
    { type: 'tool-result', toolCallId: 'call-1', result: { error: 'Date is taken' } },
    { type: 'tool-result', toolCallId: 'call-2', result: { success: true } }
  ])('lets the athlete approve after %j', async (part) => {
    stored(part)
    await expect(find()).resolves.toBeNull()
  })
})

describe('buildCanonicalApprovalResponse', () => {
  beforeEach(() => {
    prismaMock.chatMessage.findMany.mockReset()
    prismaMock.chatMessage.findFirst.mockReset()
    prismaMock.chatMessage.findFirst.mockResolvedValue(null)
  })

  it('builds a canonical approval response for a pending approval', async () => {
    prismaMock.chatMessage.findMany.mockResolvedValue([
      {
        id: 'assistant-1',
        metadata: {
          pendingApprovals: [
            {
              toolCallId: 'approval-1',
              toolName: 'create_workout',
              args: { title: 'Run' }
            }
          ]
        }
      }
    ])

    await expect(
      buildCanonicalApprovalResponse({
        roomId: 'room-1',
        approvalId: 'approval-1',
        approved: true,
        reason: 'Looks good.'
      })
    ).resolves.toEqual({
      type: 'tool-approval-response',
      toolCallId: 'approval-1',
      approvalId: 'approval-1',
      approved: true,
      reason: 'Looks good.'
    })
  })

  it('rejects unknown approval ids', async () => {
    prismaMock.chatMessage.findMany.mockResolvedValue([])

    await expect(
      buildCanonicalApprovalResponse({
        roomId: 'room-1',
        approvalId: 'missing',
        approved: true
      })
    ).rejects.toMatchObject({
      statusCode: 400
    })
  })
})

describe('drafts cancelled by a text reply', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 10, 0, seconds))

  const draft = (seconds: number, approvalIds: string[], finishedSeconds?: number) => ({
    id: `assistant-${seconds}`,
    roomId: 'room-1',
    senderId: 'ai_agent',
    createdAt: at(seconds),
    metadata: { pendingApprovals: approvalIds.map((toolCallId) => ({ toolCallId })) },
    turn: finishedSeconds === undefined ? null : { finishedAt: at(finishedSeconds) }
  })
  const text = (seconds: number, roomId = 'room-1') => ({
    id: `user-${seconds}`,
    roomId,
    senderId: 'user-1',
    createdAt: at(seconds),
    metadata: {}
  })
  const toolRow = (seconds: number) => ({
    id: `tool-${seconds}`,
    roomId: 'room-1',
    senderId: 'system_tool',
    createdAt: at(seconds),
    metadata: { toolResponse: [{ type: 'tool-result', toolCallId: 'approval-1' }] }
  })

  const storeMessages = (rows: any[]) => {
    prismaMock.chatMessage.findMany.mockImplementation(async ({ where }: any) =>
      rows
        .filter(
          (row) =>
            row.roomId === where.roomId &&
            row.senderId === where.senderId &&
            (!where.turnId || where.turnId.in.includes(row.turnId))
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    )
    prismaMock.chatMessage.findFirst.mockImplementation(
      async ({ where }: any) =>
        rows.find(
          (row) =>
            row.roomId === where.roomId &&
            !where.senderId.notIn.includes(row.senderId) &&
            row.createdAt > where.createdAt.gt &&
            (!where.createdAt.lt || row.createdAt < where.createdAt.lt)
        ) ?? null
    )
  }

  const respond = (approvalId: string, approved = true) =>
    buildCanonicalApprovalResponse({ roomId: 'room-1', approvalId, approved })

  it('rejects an old approval but accepts the re-created draft', async () => {
    storeMessages([text(0), draft(1, ['approval-1'], 5), text(10), draft(11, ['approval-2'], 15)])

    await expect(respond('approval-1')).rejects.toMatchObject({ statusCode: 409 })
    await expect(respond('approval-2')).resolves.toMatchObject({ approved: true })
  })

  it('still accepts an explicit denial of a cancelled draft', async () => {
    storeMessages([draft(1, ['approval-1'], 5), text(10)])

    await expect(respond('approval-1', false)).resolves.toMatchObject({ approved: false })
  })

  it('allows approving several pending actions one at a time', async () => {
    storeMessages([
      text(0),
      draft(1, ['approval-1', 'approval-2'], 5),
      toolRow(10),
      draft(11, [], 12)
    ])

    await expect(respond('approval-2')).resolves.toMatchObject({ approved: true })
  })

  it('ignores messages sent before the draft was finished, at the same time, or elsewhere', async () => {
    storeMessages([draft(1, ['approval-1'], 5), text(3), text(5), text(10, 'room-2')])

    await expect(respond('approval-1')).resolves.toMatchObject({ approved: true })
  })

  it('uses the draft creation time when its turn is gone', async () => {
    storeMessages([draft(1, ['approval-1']), text(3)])

    await expect(respond('approval-1')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('rejects a refused approval once a corrected draft is waiting', async () => {
    const refusal = {
      ...toolRow(10),
      turnId: 'turn-2',
      metadata: {
        toolResponse: [
          { type: 'tool-result', toolCallId: 'approval-1', result: { error: 'Date is taken' } }
        ]
      }
    }
    const first = draft(1, ['approval-1'], 5)
    storeMessages([first, refusal, { ...draft(11, [], 12), turnId: 'turn-2' }])
    await expect(respond('approval-1')).resolves.toMatchObject({ approved: true })

    storeMessages([first, refusal, { ...draft(11, ['approval-2'], 12), turnId: 'turn-2' }])
    await expect(respond('approval-1')).rejects.toMatchObject({ statusCode: 409 })
    await expect(respond('approval-2')).resolves.toMatchObject({ approved: true })
  })

  describe('denyCancelledApproval', () => {
    const history = (respondedSeconds: number) => [
      { id: 'assistant-1', role: 'assistant', parts: [] },
      {
        id: 'tool-1',
        role: 'tool',
        createdAt: at(respondedSeconds).toISOString(),
        parts: [
          {
            type: 'tool-approval-response',
            toolCallId: 'approval-1',
            approvalId: 'approval-1',
            approved: true
          }
        ]
      }
    ]

    it('denies a stored approval that followed a text reply', async () => {
      storeMessages([draft(1, ['approval-1'], 5), text(10)])

      const result = await denyCancelledApproval('room-1', history(20))

      expect(result[1].parts[0]).toMatchObject({ approvalId: 'approval-1', approved: false })
    })

    it('keeps an approval given before the next message', async () => {
      storeMessages([draft(1, ['approval-1'], 5), text(30)])
      const messages = history(20)

      await expect(denyCancelledApproval('room-1', messages)).resolves.toBe(messages)
    })
  })
})
