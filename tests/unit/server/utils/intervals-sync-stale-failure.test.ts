import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { updateIntervalsPlannedWorkout } from '../../../../server/utils/intervals'
import { processSyncQueueItem } from '../../../../server/utils/intervals-sync'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: vi.fn(), updateMany: vi.fn() },
    syncQueue: { updateMany: vi.fn() },
    integration: { findFirst: vi.fn() }
  }
}))

vi.mock('../../../../server/utils/intervals', () => ({
  updateIntervalsPlannedWorkout: vi.fn(),
  cleanIntervalsDescription: (value: string) => value,
  isIntervalsEventId: () => true
}))

describe('processSyncQueueItem permanent failure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({ structureRevision: 1 } as any)
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'i-1' } as any)
    vi.mocked(prisma.syncQueue.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(new Error('boom'))
  })

  it('only marks the revision it tried to publish as FAILED', async () => {
    await processSyncQueueItem({
      id: 'q-1',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'pw-1',
      operation: 'UPDATE',
      structureRevision: 1,
      attempts: 2,
      payload: { externalId: '1' }
    })

    expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pw-1', structureRevision: 1 } })
    )
  })
})
