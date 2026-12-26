import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ remove: vi.fn(async () => ({ deleted: { count: 0 }, queued: 0 })) }))

vi.mock('../../../../server/utils/db', () => {
  const prisma: any = {
    event: { findMany: vi.fn(async () => [{ externalId: '104' }]) },
    integration: { findFirst: vi.fn(async () => null) },
    plannedWorkout: { findMany: vi.fn(async () => []), createMany: vi.fn() }
  }
  prisma.$transaction = (run: any) => run(prisma)
  return { prisma }
})
vi.mock('../../../../server/utils/published-event-removal', () => ({
  deletePlannedWorkoutsAndQueueRemovals: h.remove,
  isCompletedPlannedWorkout: vi.fn()
}))
vi.mock('../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

const { schedulePreparedPlannedWorkouts } =
  await import('../../../../server/utils/planned-workout-service')

describe('replacing the calendar with a library plan (CW-1425)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('leaves the races of the athlete', async () => {
    await schedulePreparedPlannedWorkouts('user-1', [], { replaceFrom: new Date('2027-01-01') })

    const [, , where] = h.remove.mock.lastCall as any
    expect(where.externalId).toEqual({ notIn: ['104'] })
    expect(where.AND).toContainEqual({
      OR: [{ category: null }, { category: { notIn: ['EVENT', 'RACE_A', 'RACE_B', 'RACE_C'] } }]
    })
  })
})
