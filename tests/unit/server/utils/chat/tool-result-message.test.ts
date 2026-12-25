import { beforeEach, describe, expect, it, vi } from 'vitest'

const { chatMessage } = vi.hoisted(() => ({
  chatMessage: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() }
}))

vi.mock('../../../../../server/utils/db', () => ({ prisma: { chatMessage } }))

const { chatTurnService } = await import('../../../../../server/utils/services/chatTurnService')

const answer = (toolCallId: string, approved: boolean) => ({
  type: 'tool-approval-response',
  toolCallId,
  approvalId: toolCallId,
  approved
})
const result = (toolCallId: string) => ({ type: 'tool-result', toolCallId, result: { ok: true } })
const save = async (stored: any[], toolResponses: any[]) => {
  chatMessage.findFirst.mockResolvedValue({ id: 'tool-1', metadata: { toolResponse: stored } })
  await chatTurnService.upsertToolResultMessage({
    turnId: 'turn-1',
    roomId: 'room-1',
    toolResponses
  })
  return chatMessage.update.mock.calls[0]![0].data.metadata.toolResponse
}

describe('upsertToolResultMessage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps a denial when the answer to it runs another tool', async () => {
    const denial = answer('call-1', false)
    await expect(save([denial], [result('call-2')])).resolves.toEqual([denial, result('call-2')])
  })

  it('replaces an approval with the result of its action', async () => {
    await expect(save([answer('call-1', true)], [result('call-1')])).resolves.toEqual([
      result('call-1')
    ])
  })

  it('replaces the results saved earlier in the turn', async () => {
    const both = [result('call-1'), result('call-2')]
    await expect(save([result('call-1')], both)).resolves.toEqual(both)
  })
})
