import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryTools } from '../../../../../server/utils/ai-tools/memory'
import { userMemoryService } from '../../../../../server/utils/services/userMemoryService'

vi.mock('../../../../../server/utils/services/userMemoryService', () => ({
  buildMemoryCandidate: (candidate: any) => candidate,
  userMemoryService: {
    forgetByContent: vi.fn(),
    saveMemory: vi.fn(async (_userId: string, memory: any) => ({ created: true, memory })),
    listMemories: vi.fn(async () => []),
    updateMemory: vi.fn(async (_userId: string, id: string) => ({ id }))
  }
}))

const options = { toolCallId: '1', messages: [], context: {} }

describe('memories of one chat', () => {
  beforeEach(() => vi.clearAllMocks())

  it('saves them with their room', async () => {
    await memoryTools('user-1', 'room-1').remember_memory.execute!(
      { content: 'Sore knee', scope: 'ROOM' },
      options
    )
    expect(userMemoryService.saveMemory).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ scope: 'ROOM', roomId: 'room-1' }),
      expect.anything()
    )
  })

  it('refuses them where there is no room', async () => {
    const tools = memoryTools('user-1')

    await expect(
      tools.remember_memory.execute!({ content: 'Sore knee', scope: 'ROOM' }, options)
    ).resolves.toMatchObject({ success: false })
    await expect(
      tools.update_memory.execute!({ memoryId: 'm1', scope: 'ROOM' }, options)
    ).resolves.toMatchObject({ success: false })

    expect(userMemoryService.saveMemory).not.toHaveBeenCalled()
    expect(userMemoryService.updateMemory).not.toHaveBeenCalled()
  })

  it.each([
    ['room-1', 'room-1'],
    [undefined, null]
  ])('lists only the global ones and those of room %s (CW-1411)', async (room, visibleInRoom) => {
    await memoryTools('user-1', room).list_memories.execute!({}, options)

    expect(userMemoryService.listMemories).toHaveBeenCalledWith({ userId: 'user-1', visibleInRoom })
  })
})

it.each(['not_found', 'ambiguous', 'archived'] as const)(
  'only releases the key when nothing was archived (%s)',
  async (status) => {
    vi.mocked(userMemoryService.forgetByContent).mockResolvedValueOnce({
      status,
      matches: []
    } as any)
    const result = await memoryTools('user-1').forget_memory.execute!({ content: 'test' }, options)
    expect(isWriteRefusal(result)).toBe(status !== 'archived')
  }
)

it.each([
  ['update_memory', { content: 'Knee is fine' }, 'remember_memory'],
  ['forget_memory', {}, 'already']
] as const)('%s tells that the memory was deleted before', async (tool, change, hint) => {
  vi.mocked(userMemoryService.updateMemory).mockResolvedValueOnce(null)
  const result = await (memoryTools('user-1')[tool] as any).execute(
    { memoryId: 'm1', ...change },
    options
  )
  expect(userMemoryService.updateMemory).toHaveBeenLastCalledWith(
    'user-1',
    'm1',
    expect.anything(),
    { onlyActive: true }
  )
  expect(result).toMatchObject({ success: false, error: expect.stringContaining(hint) })
  expect(isWriteRefusal(result)).toBe(true)
})
