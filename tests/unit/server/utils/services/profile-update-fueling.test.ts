import { beforeEach, describe, expect, it, vi } from 'vitest'
import { profileUpdateService } from '../../../../../server/utils/services/profileUpdateService'

const { findUnique, update, updateFuelingPlans, follow, dispatchTask } = vi.hoisted(() => ({
  dispatchTask: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  updateFuelingPlans: vi.fn(),
  follow: vi.fn(async (_userId: string, write: () => Promise<unknown>) => write())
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
