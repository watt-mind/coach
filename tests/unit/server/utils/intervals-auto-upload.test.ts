import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { autoUploadPlannedWorkoutToIntervalsIfEnabled } from '../../../../server/utils/intervals-sync'
import { plannedWorkoutPublishRepository } from '../../../../server/utils/repositories/plannedWorkoutPublishRepository'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: { findFirst: vi.fn() },
    user: { findUnique: vi.fn() },
    plannedWorkout: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 }))
    },
    syncQueue: { create: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/repositories/plannedWorkoutPublishRepository', () => ({
  plannedWorkoutPublishRepository: {
    markUpdated: vi.fn(async () => ({ count: 1 })),
    upsert: vi.fn()
  }
}))

// The real event builder runs; only the request itself is replaced.
const request = vi.fn()

const upload = (fields: Record<string, unknown>) => {
  const workout = {
    id: 'planned-1',
    userId: 'user-1',
    externalId: 'ai_gen_1',
    date: new Date('2026-03-16T00:00:00Z'),
    title: 'Workout',
    type: 'Ride',
    ...fields
  }
  vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(workout as any)
  return autoUploadPlannedWorkoutToIntervalsIfEnabled(workout)
}
const sentEvent = () => JSON.parse(request.mock.calls[0]![1].body)

describe('automatic Intervals.icu upload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', request)
    request.mockImplementation(async () => Response.json({ id: 555 }))
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({
      id: 'integration-1',
      provider: 'intervals',
      accessToken: 'token',
      externalUserId: 'i1',
      settings: {}
    } as any)
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([0, null, 3600])('does not publish a rest day with duration %s', async (durationSec) => {
    await expect(upload({ type: 'Rest', durationSec })).resolves.toEqual({
      attempted: false,
      synced: false
    })

    expect(request).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
    expect(plannedWorkoutPublishRepository.upsert).not.toHaveBeenCalled()
  })

  it('sends no duration for an explicit zero', async () => {
    await expect(upload({ durationSec: 0 })).resolves.toMatchObject({ synced: true })

    expect(request).toHaveBeenCalledTimes(1)
    expect(sentEvent()).not.toHaveProperty('duration')
  })

  it.each([
    [undefined, 3600],
    [null, 3600],
    [5400, 5400]
  ])('sends duration %s as %s', async (durationSec, sent) => {
    await expect(upload({ durationSec })).resolves.toMatchObject({ attempted: true, synced: true })

    expect(sentEvent().duration).toBe(sent)
  })
})
