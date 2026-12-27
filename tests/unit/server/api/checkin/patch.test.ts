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

describe('PATCH /api/checkin/:id from an editor opened before another device saved', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(dailyCheckinRepository.findById).mockResolvedValue({
      id: 'c1',
      userId: 'user-1',
      status: 'COMPLETED',
      questions: stored
    } as any)
  })

  it('keeps the answer saved elsewhere when another question is removed', async () => {
    await patch({ questions: [{ id: 'a', text: 'Rested?', answer: null }] })

    expect(dailyCheckinRepository.update).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ questions: [stored[0]] }),
      stored
    )
  })

  it('refuses to remove a question whose answer the editor has not seen', async () => {
    await expect(
      patch({ questions: [{ id: 'b', text: 'Sore?', answer: null }] })
    ).rejects.toMatchObject({ statusCode: 409, data: { questions: stored } })
    expect(dailyCheckinRepository.update).not.toHaveBeenCalled()

    await patch({
      questions: [{ id: 'b', text: 'Sore?', answer: null }],
      seenAnswers: { a: 'YES' }
    })
    expect(dailyCheckinRepository.update).toHaveBeenCalled()
  })

  it('refuses to bring back questions that were replaced', async () => {
    await expect(
      patch({ questions: [{ id: 'a', text: 'Slept well?', answer: 'NO' }] })
    ).rejects.toMatchObject({ statusCode: 409 })
  })
})
