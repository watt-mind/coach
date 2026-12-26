import { beforeEach, describe, expect, it, vi } from 'vitest'

import { publishPlannedWorkoutToRouvy } from '../../../../server/utils/rouvy-workout-publisher'

const { waitForSharedLock, pushRouvyWorkout, upsertTarget, getTarget } = vi.hoisted(() => {
  vi.stubGlobal('createError', (err: any) =>
    Object.assign(new Error(err.message), { statusCode: err.statusCode })
  )
  return {
    waitForSharedLock: vi.fn(),
    pushRouvyWorkout: vi.fn(),
    upsertTarget: vi.fn(),
    getTarget: vi.fn()
  }
})

vi.mock('../../../../server/utils/shared-lock', () => ({ waitForSharedLock }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findFirst: vi.fn(async () => ({ id: 'int-rouvy', accessToken: 'tok' }))
    }
  }
}))
vi.mock('../../../../server/utils/rouvy', () => ({ pushRouvyWorkout }))
vi.mock('../../../../server/utils/repositories/plannedWorkoutPublishRepository', () => ({
  plannedWorkoutPublishRepository: { upsert: upsertTarget, getByProvider: getTarget }
}))
vi.mock('../../../../server/utils/canonical-workout-serializer', () => ({
  serializeCanonicalDownload: vi.fn(() => '<workout_file/>')
}))
vi.mock('../../../../server/utils/planned-workout-publish-guards', () => ({
  appendPublishStalenessWarning: (msg: string) => msg,
  buildPublishWarnings: () => undefined,
  loadPlannedWorkoutPublishContext: vi.fn(async () => ({
    ok: true,
    context: {
      workout: {
        id: 'pw-1',
        title: 'Threshold',
        date: new Date('2026-08-01T00:00:00Z'),
        startTime: '08:00',
        structuredWorkout: { steps: [] },
        user: { timezone: 'UTC', ftp: 250 }
      },
      sportSettings: null,
      settingsStaleness: { stale: false }
    }
  }))
}))

describe('publishPlannedWorkoutToRouvy shared lock', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    pushRouvyWorkout.mockResolvedValue({ workoutId: 'rouvy-7' })
  })

  it('acquires and releases a per-workout lock and rejects with 409 when busy', async () => {
    const release = vi.fn(async () => {})
    waitForSharedLock.mockResolvedValueOnce(release)

    await expect(publishPlannedWorkoutToRouvy('pw-1', 'user-1')).resolves.toMatchObject({
      success: true
    })
    expect(waitForSharedLock).toHaveBeenCalledWith(
      'rouvy-publish:pw-1',
      expect.objectContaining({ waitMs: 20_000 })
    )
    expect(release).toHaveBeenCalledTimes(1)

    waitForSharedLock.mockImplementationOnce(async (_key, opts) => {
      throw opts.busyError()
    })
    await expect(publishPlannedWorkoutToRouvy('pw-1', 'user-1')).rejects.toMatchObject({
      statusCode: 409
    })
  })

  it('does not send the workout again when the request waited for another one', async () => {
    waitForSharedLock.mockResolvedValueOnce(async () => {})
    getTarget.mockResolvedValueOnce({
      status: 'SYNCED',
      lastSyncedAt: new Date(Date.now() + 1000)
    })

    await expect(publishPlannedWorkoutToRouvy('pw-1', 'user-1')).resolves.toMatchObject({
      success: true
    })
    expect(pushRouvyWorkout).not.toHaveBeenCalled()
  })
})
