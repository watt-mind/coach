import { beforeEach, describe, expect, it, vi } from 'vitest'

import { startFirstInsight } from '../../../../server/utils/first-insight'
import { resolveOnboardingStatus } from '../../../../server/utils/onboarding-status'
import { checkQuota } from '../../../../server/utils/quotas/engine'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'

const { report } = vi.hoisted(() => ({
  report: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() }
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    report,
    $transaction: (run: (tx: unknown) => unknown) => run({ report, $executeRaw: vi.fn() })
  }
}))
vi.mock('../../../../server/utils/onboarding-status', () => ({ resolveOnboardingStatus: vi.fn() }))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../server/utils/task-run-events', () => ({ publishTaskRunStartedEvent: vi.fn() }))

const withState = (insightState: string) =>
  vi.mocked(resolveOnboardingStatus).mockResolvedValue({ insightState } as any)

describe('startFirstInsight', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    report.findFirst.mockResolvedValue(null)
    report.create.mockResolvedValue({ id: 'report-1' })
  })

  it('makes one athlete profile when there are workouts to describe', async () => {
    withState('available')

    expect(await startFirstInsight('user-1')).toBe('running')
    expect(checkQuota).toHaveBeenCalledWith('user-1', 'athlete_profile_generation')
    expect(dispatchTask).toHaveBeenCalledWith(
      'generate-athlete-profile',
      { userId: 'user-1', reportId: 'report-1', source: 'AUTOMATIC' },
      expect.anything()
    )
  })

  it.each(['waiting', 'needs_workouts', 'running', 'failed', 'off', 'ready'])(
    'starts nothing by itself while the state is %s',
    async (state) => {
      withState(state)

      expect(await startFirstInsight('user-1')).toBe(state)
      expect(report.create).not.toHaveBeenCalled()
    }
  )

  it('starts a failed one again when the athlete asks', async () => {
    withState('failed')

    expect(await startFirstInsight('user-1', { retry: true })).toBe('running')
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it('does not start a second one from another tab', async () => {
    withState('available')
    report.findFirst.mockResolvedValue({ id: 'report-0' })

    expect(await startFirstInsight('user-1')).toBe('running')
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('marks the report as failed when the job cannot be queued', async () => {
    withState('available')
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('queue down'))

    await expect(startFirstInsight('user-1')).rejects.toThrow('queue down')
    expect(report.updateMany).toHaveBeenCalledWith({
      where: { id: 'report-1', status: 'QUEUED' },
      data: { status: 'FAILED' }
    })
  })
})
