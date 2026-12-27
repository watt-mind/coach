import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dailyCheckinRepository } from '../../../../../server/utils/repositories/dailyCheckinRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'c1')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error('failed'), err))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: { findById: vi.fn(), update: vi.fn() }
}))

const stored = [
  { id: 'a', text: 'Rested?', answer: 'YES' },
  { id: 'b', text: 'Sore?', answer: null }
]
const patch = async (body: Record<string, unknown>) =>
  (await import('../../../../../server/api/checkin/[id].patch')).default({ body } as any)

describe('PATCH /api/checkin/:id', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(dailyCheckinRepository.findById).mockResolvedValue({
      id: 'c1',
      userId: 'user-1',
      status: 'COMPLETED',
      questions: stored
    } as any)
  })

  it('keeps why a question was asked when an editor leaves it out', async () => {
    const reasoned = [{ ...stored[0], reasoning: 'Short night' }]
    vi.mocked(dailyCheckinRepository.findById).mockResolvedValue({
      id: 'c1',
      userId: 'user-1',
      status: 'COMPLETED',
      questions: reasoned
    } as any)
    await patch({ questions: [{ id: 'a', text: 'Rested?', answer: 'NO' }] })

    expect(dailyCheckinRepository.update).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ questions: [{ ...reasoned[0], answer: 'NO' }] }),
      reasoned
    )
  })
})

describe('PATCH /api/checkin/:id from an editor without the list it was opened with', () => {
  it('keeps an answer given elsewhere when that editor removes another question', async () => {
    vi.clearAllMocks()
    vi.mocked(dailyCheckinRepository.findById).mockResolvedValue({
      id: 'c1',
      userId: 'user-1',
      status: 'COMPLETED',
      questions: stored
    } as any)

    await patch({ questions: [{ id: 'a', text: 'Rested?', answer: null }] })

    expect(vi.mocked(dailyCheckinRepository.update).mock.calls[0]![1].questions).toEqual([
      stored[0]
    ])
  })
})
