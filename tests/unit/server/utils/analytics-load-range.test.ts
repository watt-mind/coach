import { describe, expect, it, vi } from 'vitest'
import { queryLoadSeries } from '../../../../server/utils/analytics/pmc-series'

const days = vi.hoisted(() => vi.fn(async (..._args: any[]) => []))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: async () => ({ timezone: 'UTC' }) },
    workout: { findFirst: async () => ({ date: new Date('2015-01-07T09:00:00Z') }) },
    wellness: { findFirst: async () => null }
  }
}))
vi.mock('../../../../server/utils/training-stress', async (original) => ({
  ...(await original<typeof import('../../../../server/utils/training-stress')>()),
  getInitialPMCValues: async () => ({ ctl: 0, atl: 0 }),
  calculatePMCForDateRange: days,
  getCurrentFitnessSummary: async () => ({})
}))

const firstDay = async (startDate: string) => {
  days.mockClear()
  await queryLoadSeries('u1', {
    timeRange: {
      startDate: new Date(startDate),
      endDate: new Date('2026-12-20T23:59:59.999Z')
    },
    grouping: 'monthly',
    metrics: [{ field: 'ctl', aggregation: 'avg' }]
  })
  return days.mock.calls[0]![0].toISOString().slice(0, 10)
}

describe('fitness chart over many years (CW-1458)', () => {
  it('starts with the asked range, not ten years before its end', async () => {
    expect(await firstDay('2015-01-01T00:00:00.000Z')).toBe('2015-01-01')
  })

  it('starts a longer range with the month of the first record', async () => {
    expect(await firstDay('1970-01-01T00:00:00.000Z')).toBe('2015-01-01')
  })
})
