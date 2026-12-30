import { beforeEach, describe, expect, it, vi } from 'vitest'
import { withholdMisleadingAdvice } from '../../../../server/utils/daily-recommendation-delivery'

const { findRun, renew } = vi.hoisted(() => ({ findRun: vi.fn(), renew: vi.fn() }))
vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../server/utils/recommendation-inputs', () => ({
  findTodaysRecommendationRun: findRun,
  FINISHED_STATUSES: ['COMPLETED', 'DISMISSED']
}))
vi.mock('../../../../server/utils/recommendation-renewal', () => ({
  renewRecommendationAfterSync: renew
}))

const athlete = {
  id: 'athlete',
  timezone: 'UTC',
  aiAutoAnalyzeReadiness: true,
  aiConsentGranted: true
}

describe('withholdMisleadingAdvice', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    [false, false, false, 0],
    // Today hides it after more training, but no new one is paid for
    [false, true, true, 0],
    [true, true, true, 1]
  ])(
    'with misleading %s and obsolete %s withholds %s and starts %i',
    async (isMisleading, isObsolete, withheld, started) => {
      findRun.mockResolvedValue({ isMisleading, isObsolete })
      await expect(withholdMisleadingAdvice(athlete, new Date('2026-03-10'))).resolves.toBe(
        withheld
      )
      expect(renew).toHaveBeenCalledTimes(started)
    }
  )
})
