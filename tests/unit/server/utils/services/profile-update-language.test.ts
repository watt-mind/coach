import { beforeEach, expect, it, vi } from 'vitest'
import { profileUpdateService } from '../../../../../server/utils/services/profileUpdateService'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    scoreTrendExplanation: { updateMany: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: { update: vi.fn() }
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics: vi.fn() }
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ language: 'English' } as any)
})

it('expires the score explanations only when the language changes', async () => {
  await profileUpdateService.updateProfile('u1', { language: 'English' })
  expect(prisma.scoreTrendExplanation.updateMany).not.toHaveBeenCalled()

  await profileUpdateService.updateProfile('u1', { language: 'German' })
  expect(prisma.scoreTrendExplanation.updateMany).toHaveBeenCalledWith({
    where: { userId: 'u1', expiresAt: { gt: expect.any(Date) } },
    data: { expiresAt: expect.any(Date) }
  })
})
