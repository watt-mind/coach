import { beforeEach, describe, expect, it, vi } from 'vitest'

import { athleteMetricsService } from '../../../../server/utils/athleteMetricsService'
import { prisma } from '../../../../server/utils/db'
import { bodyMeasurementRepository } from '../../../../server/utils/repositories/bodyMeasurementRepository'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'
import { userRepository } from '../../../../server/utils/repositories/userRepository'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    wellness: { findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn(), update: vi.fn() },
    bodyMeasurementEntry: { findFirst: vi.fn(), findMany: vi.fn() },
    goal: { findMany: vi.fn(async () => []) }
  }
}))

const day = new Date('2026-03-04T00:00:00Z')

describe('a synced weight the athlete took back', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ weight: 72 } as any)
    vi.spyOn(bodyMeasurementRepository, 'getLatestForMetric').mockResolvedValue(null as any)
    vi.spyOn(userRepository, 'getById').mockResolvedValue({ id: 'user-1' } as any)
    vi.spyOn(sportSettingsRepository, 'getDefault').mockResolvedValue(null as any)
  })

  it('leaves the profile with it', async () => {
    await athleteMetricsService.releaseSyncedWeight('user-1', 72)

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1', weight: 72, weightSourceMode: { not: 'PROFILE_LOCK' } },
      data: { weight: null }
    })
  })

  it('stays in the profile when the athlete typed it there', async () => {
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue({ id: 'typed' } as any)

    await athleteMetricsService.releaseSyncedWeight('user-1', 72)

    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('is not brought back by the next sync', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      id: 'w1',
      date: day,
      weight: 72
    } as any)
    vi.mocked(prisma.bodyMeasurementEntry.findMany)
      .mockResolvedValueOnce([
        {
          metricKey: 'weight',
          value: 72,
          recordedAt: day,
          source: 'withings',
          sourceRefId: 'w1',
          isDeleted: true
        }
      ] as any)
      .mockResolvedValueOnce([])

    await athleteMetricsService.updateMetrics(
      'user-1',
      { weight: 72, date: day },
      { weightUpdateSource: 'sync' }
    )

    expect(prisma.user.update).not.toHaveBeenCalled()
    expect(prisma.wellness.upsert).not.toHaveBeenCalled()
    expect(prisma.wellness.update).not.toHaveBeenCalled()
  })
})
