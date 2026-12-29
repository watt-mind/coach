import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failRecommendation } from '../../../../server/utils/recommendation-failure'

const { failUnfinished, findById, resume } = vi.hoisted(() => ({
  failUnfinished: vi.fn(),
  findById: vi.fn(),
  resume: vi.fn()
}))
vi.mock('../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { failUnfinished, findById }
}))
vi.mock('../../../../server/utils/recommendation-renewal', () => ({ resumeOvertakenRun: resume }))

describe('failRecommendation', () => {
  const date = new Date('2026-03-10T00:00:00Z')
  beforeEach(() => {
    vi.clearAllMocks()
    findById.mockResolvedValue({ date })
  })

  it('starts the stopped run again, whoever ends the request', async () => {
    failUnfinished.mockResolvedValue({ count: 1 })
    await failRecommendation('athlete', 'rec-1')
    expect(resume).toHaveBeenCalledExactlyOnceWith('athlete', 'rec-1', date)
  })

  it('leaves one that already ended alone', async () => {
    failUnfinished.mockResolvedValue({ count: 0 })
    await failRecommendation('athlete', 'rec-1', date)
    expect(resume).not.toHaveBeenCalled()
  })
})
