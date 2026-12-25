import { describe, expect, it, vi } from 'vitest'

import { resolveOnboardingStatus } from '../../../../server/utils/onboarding-status'
import { prisma } from '../../../../server/utils/db'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({
        currentFitnessScore: null,
        accounts: [],
        integrations: []
      }))
    },
    report: { count: vi.fn(async () => 0) },
    goal: { findMany: vi.fn(async () => []) },
    trainingPlan: { findFirst: vi.fn(async () => null) },
    activityRecommendation: { findFirst: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/date', () => ({
  getUserTimezone: async () => 'UTC',
  getUserLocalDate: () => new Date('2026-12-25T00:00:00Z')
}))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { count: async () => 1 }
}))
vi.mock('../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { count: async () => 0 }
}))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { count: async () => 0 }
}))
vi.mock('../../../../server/utils/onboarding-restart', () => ({
  getActiveOnboardingRestart: async () => null,
  hasFirstValueViewedSinceRestart: async () => false
}))

describe('first coaching insight', () => {
  it.each(['PROCESSING', 'FAILED', 'COMPLETED'])(
    'counts a %s recommendation only when it is finished',
    async (status) => {
      vi.mocked(prisma.activityRecommendation.findFirst).mockImplementation((async ({
        where
      }: any) => (!where.status || where.status === status ? { id: 'rec', status } : null)) as any)

      const result = await resolveOnboardingStatus('user-1')

      expect(result.hasFirstInsight).toBe(status === 'COMPLETED')
    }
  )

  it('counts a workout recorded by two apps once', async () => {
    const count = vi.spyOn(workoutRepository, 'count')

    await resolveOnboardingStatus('user-1')

    expect(count.mock.calls[0]![1]?.includeDuplicates).toBeFalsy()
  })
})
