import { beforeEach, describe, expect, it, vi } from 'vitest'
import { profileUpdateService } from '../../../../../server/utils/services/profileUpdateService'

const { findUnique, update, updateFuelingPlans, follow, dispatchTask } = vi.hoisted(() => ({
  dispatchTask: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  updateFuelingPlans: vi.fn(),
  follow: vi.fn(async (_userId: string, write: () => Promise<unknown>) => write())
}))

const { getForUser, scheduleStressRecalculation } = vi.hoisted(() => ({
  getForUser: vi.fn(),
  scheduleStressRecalculation: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser }
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  scheduleStressRecalculation
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { user: { findUnique } } }))
vi.mock('../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: { update }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getDefault: vi.fn(async () => null) }
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: {
    updateMetrics: vi.fn(),
    updateFuelingPlans,
    withFuelingFollowingWeight: follow
  }
}))

describe('profile updates that move fueling plans', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getForUser.mockResolvedValue([])
    dispatchTask.mockResolvedValue({ id: 'run' })
    findUnique.mockResolvedValue({ timezone: 'Pacific/Auckland', weightSourceMode: 'AUTO' })
  })

  it('rebuilds the days ahead after a change of time zone', async () => {
    await profileUpdateService.updateProfile('user-1', { timezone: 'America/Los_Angeles' })
    expect(updateFuelingPlans).toHaveBeenCalledWith('user-1', true)
  })

  it('leaves the past days to a job, and saves when it cannot be queued', async () => {
    dispatchTask.mockRejectedValue(new Error('queue down'))
    await profileUpdateService.updateProfile('user-1', { timezone: 'America/Los_Angeles' })
    expect(dispatchTask).toHaveBeenCalledWith(
      'refresh-timezone-days',
      {
        userId: 'user-1',
        oldTimezone: 'Pacific/Auckland',
        newTimezone: 'America/Los_Angeles'
      },
      expect.anything()
    )
  })

  it('rebuilds them once when the weight or the FTP changed too', async () => {
    const timezone = 'America/Los_Angeles'
    await profileUpdateService.updateProfile('user-1', { timezone, ftp: 250 })
    // updateMetrics does it for the new FTP
    expect(updateFuelingPlans).not.toHaveBeenCalled()
  })

  it('leaves them alone when the zone in use stays UTC', async () => {
    findUnique.mockResolvedValue({ timezone: null, weightSourceMode: 'AUTO' })
    await profileUpdateService.updateProfile('user-1', { timezone: 'UTC' })
    expect(updateFuelingPlans).not.toHaveBeenCalled()
  })

  it('leaves them alone for the same time zone and weight source', async () => {
    await profileUpdateService.updateProfile('user-1', {
      timezone: 'Pacific/Auckland',
      weightSourceMode: 'AUTO'
    })
    expect(updateFuelingPlans).not.toHaveBeenCalled()
    expect(follow).not.toHaveBeenCalled()
  })

  it('has fueling follow a locked profile weight', async () => {
    await profileUpdateService.updateProfile('user-1', { weightSourceMode: 'PROFILE_LOCK' })
    expect(follow).toHaveBeenCalledWith('user-1', expect.any(Function))
    expect(update).toHaveBeenCalled()
  })
})

describe('stored fitness and fatigue after travel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dispatchTask.mockResolvedValue({ id: 'run' })
    findUnique.mockResolvedValue({ timezone: 'UTC' })
    getForUser.mockResolvedValue([{ date: new Date('2013-01-02T03:00:00Z') }])
  })

  it('rebuilds from the first workout even if another part of the save later fails', async () => {
    updateFuelingPlans.mockRejectedValueOnce(new Error('later failure'))
    await expect(
      profileUpdateService.updateProfile('u', { timezone: 'America/New_York' })
    ).rejects.toThrow('later failure')
    expect(getForUser).toHaveBeenCalledWith('u', {
      orderBy: { date: 'asc' },
      select: { date: true },
      limit: 1
    })
    expect(scheduleStressRecalculation).toHaveBeenCalledExactlyOnceWith(
      'u',
      new Date('2013-01-02T03:00:00Z')
    )
    expect(update).toHaveBeenCalledBefore(scheduleStressRecalculation)
  })

  it('does no work for an unchanged zone or an empty history', async () => {
    await profileUpdateService.updateProfile('u', { timezone: 'UTC' })
    expect(getForUser).not.toHaveBeenCalled()
    getForUser.mockResolvedValue([])
    await profileUpdateService.updateProfile('u', { timezone: 'Asia/Tokyo' })
    expect(scheduleStressRecalculation).not.toHaveBeenCalled()
  })
})
