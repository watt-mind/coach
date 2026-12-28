import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import {
  calculateWorkoutStress,
  recalculateStressAfterDate
} from '../../../../../server/utils/calculate-workout-stress'
import { WhoopService } from '../../../../../server/utils/services/whoopService'
import { sleepSource } from '../../../../../server/utils/wellness-edits'
import { normalizeTSS } from '../../../../../server/utils/normalize-tss'
import {
  fetchWhoopRecoveryWithSleep,
  fetchWhoopWorkout,
  normalizeWhoopWorkout
} from '../../../../../server/utils/whoop'
import { IntegrationProviderError } from '../../../../../server/utils/integration-errors'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    $queryRaw: vi.fn(async () => []),
    workout: { findFirst: vi.fn(), findMany: vi.fn(async () => []), delete: vi.fn() },
    integration: { findUnique: vi.fn(async () => ({ ingestWorkouts: true, settings: {} })) },
    wellness: { findMany: vi.fn(), update: vi.fn() },
    personalBest: { findMany: vi.fn(async () => []) },
    userNotification: { deleteMany: vi.fn() }
  }
  prisma.$transaction = vi.fn(async (run: any) => run(prisma))
  return { prisma }
})
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(),
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn(async () => ({ tss: 42 }))
}))
vi.mock('../../../../../server/utils/whoop', () => ({
  fetchWhoopWorkout: vi.fn(),
  fetchWhoopRecoveryWithSleep: vi.fn(),
  normalizeWhoopWorkout: vi.fn(),
  normalizeWhoopRecovery: vi.fn(() => ({
    date: new Date('2026-03-01T00:00:00.000Z'),
    hrv: 50,
    restingHr: 48
  })),
  resolveWhoopRecoveryDay: vi.fn(async (_userId, _recovery, date) => date)
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { upsert: vi.fn() }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/wellness-analysis', () => ({
  triggerReadinessCheckIfNeeded: vi.fn()
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

describe('Whoop workout deletion', () => {
  const date = new Date('2026-03-02')
  const remove = () => WhoopService.processWebhookEvent('user', 'workout.deleted', { id: 'w1' })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.delete).mockResolvedValue({ plannedWorkoutId: null } as any)
  })

  it('recalculates training load from the day of the deleted workout', async () => {
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({
      id: 'stored',
      date,
      isDuplicate: false
    } as any)

    await remove()

    expect(prisma.workout.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user', source: 'whoop', externalId: 'w1' } })
    )
    expect(prisma.workout.delete).toHaveBeenCalledWith({ where: { id: 'stored' } })
    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user', date]])
  })

  it.each([null, { date, isDuplicate: true }])(
    'skips it when the workout (%j) did not count',
    async (workout) => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(workout as any)

      await remove()

      expect(recalculateStressAfterDate).not.toHaveBeenCalled()
    }
  )
})

describe('Whoop recovery deletion', () => {
  const rawJson = {
    recovery: { sleep_id: 's1' },
    sleep: { id: 's1' },
    dailySleep: { score: 86 }
  }
  const removeFrom = async (row: Record<string, unknown>) => {
    vi.mocked(prisma.wellness.update).mockReset()
    const empty = {
      hrv: null,
      restingHr: null,
      sleepSecs: null,
      sleepHours: null,
      sleepScore: null,
      recoveryScore: null,
      spO2: null,
      respiration: null,
      skinTemp: null
    }
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([
      { id: 'day', rawJson, updatedAt: new Date(0), ...empty, ...row }
    ] as any)
    await WhoopService.processWebhookEvent('user', 'sleep.deleted', { id: 's1' })
    return vi.mocked(prisma.wellness.update).mock.calls[0]![0].data as Record<string, any>
  }

  it('removes only what WHOOP wrote and brings back what it replaced', async () => {
    const data = await removeFrom({
      hrv: 50,
      restingHr: 45,
      recoveryScore: 54,
      sleepSecs: 21600,
      sleepScore: 90,
      history: [
        { source: 'oura', changes: 'created' },
        {
          source: 'whoop',
          changes: {
            hrv: { old: null, new: 50 },
            recoveryScore: { old: 86, new: 60 },
            sleepScore: { old: 70, new: 75 }
          }
        },
        { source: 'whoop', changes: { recoveryScore: { old: 60, new: 54 } } },
        { source: 'manual_edit', changes: { sleepScore: { old: 75, new: 90 } } }
      ]
    })

    expect(data).toMatchObject({ hrv: null, recoveryScore: 86 })
    for (const kept of ['restingHr', 'sleepSecs', 'sleepScore']) {
      expect(data).not.toHaveProperty(kept)
    }
    expect(data.rawJson).toEqual({ dailySleep: { score: 86 } })
    expect(data.history.at(-1)).toMatchObject({
      source: 'whoop',
      changes: { hrv: { old: 50, new: null }, recoveryScore: { old: 54, new: 86 } }
    })
  })

  it('gives a restored night back to the device that recorded it', async () => {
    const data = await removeFrom({
      sleepSecs: 27000,
      history: [
        { source: 'oura', changes: 'created' },
        {
          source: 'whoop',
          sleepSource: 'whoop',
          changes: { sleepSecs: { old: 25200, new: 27000 } }
        }
      ]
    })

    expect(data.sleepSecs).toBe(25200)
    expect(data.history.at(-1)).toMatchObject({ source: 'whoop', sleepSource: 'oura' })
  })

  it('releases a night WHOOP owned without changing its duration', async () => {
    const data = await removeFrom({
      sleepSecs: 28800,
      sleepScore: 80,
      history: [
        { source: 'intervals', changes: 'created' },
        { source: 'whoop', sleepSource: 'whoop', changes: { sleepScore: { old: null, new: 80 } } }
      ]
    })

    expect(data.sleepScore).toBeNull()
    expect(sleepSource(data.history)).toBe('intervals')
  })

  it('leaves no owner when only the athlete had recorded the night', async () => {
    const data = await removeFrom({
      sleepSecs: 28800,
      sleepScore: 80,
      history: [
        { source: 'manual_edit', changes: { sleepSecs: { old: null, new: 28800 } } },
        { source: 'whoop', changes: { sleepScore: { old: null, new: 80 } } }
      ]
    })

    expect(sleepSource(data.history)).toBeNull()
  })

  it('brings back sleep stages that WHOOP cleared', async () => {
    const data = await removeFrom({
      sleepDeepSecs: null,
      avgSleepingHr: null,
      history: [
        { source: 'oura', changes: 'created' },
        { source: 'whoop', changes: { sleepDeepSecs: { old: 5400, new: null } } }
      ]
    })

    expect(data.sleepDeepSecs).toBe(5400)
    expect(data).not.toHaveProperty('avgSleepingHr')
  })

  it('locks the day and moves updatedAt for concurrent imports', async () => {
    const data = await removeFrom({ hrv: 50, history: null })

    expect(prisma.$queryRaw).toHaveBeenCalled()
    expect(data.updatedAt.getTime()).toBeGreaterThan(0)
  })

  it('removes the values WHOOP sent from a day without history', async () => {
    const data = await removeFrom({ hrv: 50, restingHr: 45, history: null })

    expect(data.hrv).toBeNull()
    expect(data).not.toHaveProperty('restingHr')
  })
})

describe('Whoop workout webhook', () => {
  it('calculates the training load of the imported workout', async () => {
    vi.mocked(fetchWhoopWorkout).mockResolvedValue({ id: 'w1' } as any)
    vi.mocked(normalizeWhoopWorkout).mockReturnValue({ externalId: 'w1' } as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({ record: { id: 'row-1' } } as any)

    await WhoopService.processWebhookEvent('user', 'workout.updated', { id: 'w1' })

    expect(normalizeTSS).toHaveBeenCalledWith('row-1', 'user')
    expect(calculateWorkoutStress).toHaveBeenCalledWith('row-1', 'user')
  })

  it('propagates temporary WHOOP API errors instead of marking the webhook processed', async () => {
    vi.mocked(fetchWhoopWorkout).mockRejectedValueOnce(
      new IntegrationProviderError({
        provider: 'whoop',
        integrationId: 'int-1',
        statusCode: 502,
        message: 'Whoop API error fetching workout w1: 502 Bad Gateway'
      })
    )

    await expect(
      WhoopService.processWebhookEvent('user', 'workout.updated', { id: 'w1' })
    ).rejects.toBeInstanceOf(IntegrationProviderError)
  })

  it('reuses the sleep fetched alongside recovery without a second sleep request', async () => {
    vi.mocked(fetchWhoopRecoveryWithSleep).mockResolvedValueOnce({
      recovery: { sleep_id: 's1', score_state: 'SCORED' } as any,
      sleep: { id: 's1', start: '2026-03-01T23:00:00Z' } as any
    })

    await WhoopService.processWebhookEvent('user', 'recovery.updated', { id: 's1' })

    expect(fetchWhoopRecoveryWithSleep).toHaveBeenCalledTimes(1)
  })
})
