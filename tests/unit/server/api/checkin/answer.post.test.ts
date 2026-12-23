import { beforeEach, describe, expect, it, vi } from 'vitest'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: {
    findById: vi.fn().mockResolvedValue({ id: 'c1', userId: 'user-1', questions: [] }),
    update
  }
}))

describe('POST /api/checkin/answer', () => {
  beforeEach(() => {
    update.mockReset()
  })

  it.each([
    ['saves a note', { userNotes: 'Slept badly' }, 'Slept badly'],
    ['clears an emptied note', { userNotes: '' }, null],
    ['keeps the saved note when none is sent', {}, undefined]
  ])('%s', async (_label, notes, expected) => {
    const handler = (await import('../../../../../server/api/checkin/answer.post')).default
    await handler({ body: { checkinId: 'c1', answers: {}, ...notes } } as any)

    expect(update.mock.calls[0]![1].userNotes).toBe(expected)
  })
})
