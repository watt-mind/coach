import { beforeEach, describe, expect, it, vi } from 'vitest'

const updatedAt = new Date('2026-03-08T06:00:00Z')
const update = vi.hoisted(() => vi.fn())

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'u1' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    llmUsage: {
      findUnique: vi.fn(async () => ({
        id: 'usage',
        userId: 'u1',
        entityType: 'DailyCheckin',
        entityId: 'checkin'
      })),
      update: vi.fn(async () => ({ id: 'usage' }))
    },
    dailyCheckin: { findUniqueOrThrow: vi.fn(async () => ({ updatedAt })), update }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {}
}))

describe('rating a daily check-in', () => {
  beforeEach(() => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('readBody', async () => ({ llmUsageId: 'usage', feedback: 'THUMBS_UP' }))
  })

  it('does not count as a change of its answers', async () => {
    const { default: handler } = await import('../../../../../server/api/llm/feedback.post')
    await (handler as any)({})

    expect(update).toHaveBeenCalledWith({
      where: { id: 'checkin' },
      data: { feedback: 'THUMBS_UP', feedbackText: undefined, updatedAt }
    })
  })
})
