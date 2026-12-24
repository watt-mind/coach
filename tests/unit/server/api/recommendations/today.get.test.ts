import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { activityRecommendationRepository } from '../../../../../server/utils/repositories/activityRecommendationRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-12-24T00:00:00Z'))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { llmUsage: { findFirst: vi.fn(async () => null) } }
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { findToday: vi.fn() }
}))

describe('GET /api/recommendations/today', () => {
  beforeEach(() => {
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
  })

  it.each([
    ['COMPLETED', 'rest'],
    ['PROCESSING', null],
    ['FAILED', null]
  ])('for a %s analysis answers with the advice %s', async (status, expected) => {
    vi.mocked(activityRecommendationRepository.findToday).mockResolvedValue({
      id: 'rec-1',
      status,
      recommendation: 'rest'
    } as any)
    const { default: handler } = await import('../../../../../server/api/recommendations/today.get')

    await expect(handler({} as any)).resolves.toMatchObject({
      id: 'rec-1',
      status,
      recommendation: expected
    })
  })
})
