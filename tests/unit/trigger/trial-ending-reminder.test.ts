import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  userFindMany,
  emailDeliveryFindMany,
  llmUsageGroupBy,
  getActivePromotionalGrant,
  dispatchTask,
  loggerError,
  loggerWarn,
  loggerLog
} = vi.hoisted(() => ({
  userFindMany: vi.fn(),
  emailDeliveryFindMany: vi.fn(),
  llmUsageGroupBy: vi.fn(),
  getActivePromotionalGrant: vi.fn(),
  dispatchTask: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
  loggerLog: vi.fn()
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: {
      findMany: userFindMany
    },
    emailDelivery: {
      findMany: emailDeliveryFindMany
    },
    llmUsage: {
      groupBy: llmUsageGroupBy
    }
  }
}))

vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask
}))

vi.mock('../../../server/utils/partner-campaigns', () => ({ getActivePromotionalGrant }))

vi.mock('../../../server/utils/date', () => ({
  formatUserDate: vi.fn(() => 'Friday, January 1')
}))

vi.mock('../../../server/utils/quotas/registry', () => ({
  QUOTA_REGISTRY: {
    SUPPORTER: {
      daily_checkin: { limit: 1 },
      activity_recommendation: { limit: 2 },
      workout_analysis: { limit: 3 },
      chat: { limit: 4 }
    }
  }
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: {
    log: loggerLog,
    warn: loggerWarn,
    error: loggerError
  },
  task: vi.fn().mockImplementation((config) => ({
    run: config.run,
    id: config.id
  }))
}))

function trialUser(id: string, trialEndsAt: Date) {
  return {
    id,
    name: `User ${id}`,
    email: `${id}@example.com`,
    timezone: 'UTC',
    trialEndsAt,
    subscriptionTier: 'FREE',
    subscriptionStatus: 'NONE',
    subscriptionPeriodEnd: null
  }
}

describe('trialEndingReminderCron', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    llmUsageGroupBy.mockResolvedValue([])
    getActivePromotionalGrant.mockResolvedValue(null)
    emailDeliveryFindMany.mockResolvedValue([])
    dispatchTask.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('continues dispatching after a mid-loop failure, then throws with counts only', async () => {
    const trialEndsAt = new Date()
    trialEndsAt.setUTCDate(trialEndsAt.getUTCDate() + 2)
    trialEndsAt.setUTCHours(12, 0, 0, 0)

    userFindMany.mockResolvedValue([
      trialUser('user-1', trialEndsAt),
      trialUser('user-2', trialEndsAt),
      trialUser('user-3', trialEndsAt)
    ])

    dispatchTask
      .mockResolvedValueOnce({ id: 'run-1' })
      .mockRejectedValueOnce(new Error('dispatch failed'))
      .mockResolvedValueOnce({ id: 'run-3' })

    const { trialEndingReminderCron } = await import('../../../trigger/trial-ending-reminder')
    const error = await (trialEndingReminderCron as any).run().catch((err: Error) => err)

    expect(dispatchTask).toHaveBeenCalledTimes(3)
    expect(dispatchTask.mock.calls[0][1]).toEqual(
      expect.objectContaining({ userId: 'user-1', templateKey: 'TrialEndingSoon' })
    )
    expect(dispatchTask.mock.calls[1][1]).toEqual(
      expect.objectContaining({ userId: 'user-2', templateKey: 'TrialEndingSoon' })
    )
    expect(dispatchTask.mock.calls[2][1]).toEqual(
      expect.objectContaining({ userId: 'user-3', templateKey: 'TrialEndingSoon' })
    )
    expect(loggerError).toHaveBeenCalledWith(
      'Failed to dispatch trial ending reminder',
      expect.objectContaining({ userId: 'user-2' })
    )
    expect(error.message).toBe(
      'Trial ending reminder failed for 1 of 3 users (2 dispatched, 0 skipped)'
    )
  })

  const runAt = async (now: string) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(now))
    const { trialEndingReminderCron } = await import('../../../trigger/trial-ending-reminder')
    return (trialEndingReminderCron as any).run()
  }
  const sentKeys = () => dispatchTask.mock.calls.map((call) => call[1].idempotencyKey)

  it('selects only free, active users whose trial ends tomorrow or the day after', async () => {
    userFindMany.mockResolvedValue([])

    await runAt('2026-03-10T09:00:00Z')

    expect(userFindMany.mock.calls[0]![0].where).toEqual({
      subscriptionTier: 'FREE',
      deactivatedAt: null,
      trialEndsAt: {
        gte: new Date('2026-03-11T00:00:00Z'),
        lt: new Date('2026-03-13T00:00:00Z')
      }
    })
  })

  it('catches up a user missed yesterday and skips one who already has a delivery', async () => {
    userFindMany.mockResolvedValue([
      trialUser('missed', new Date('2026-03-11T12:00:00Z')),
      trialUser('reminded', new Date('2026-03-11T12:00:00Z'))
    ])
    emailDeliveryFindMany.mockResolvedValue([
      { idempotencyKey: 'trial-ending:reminded:2026-03-11' }
    ])

    const result = await runAt('2026-03-10T09:00:00Z')

    expect(sentKeys()).toEqual(['trial-ending:missed:2026-03-11'])
    expect(emailDeliveryFindMany).toHaveBeenCalledTimes(1)
    expect(emailDeliveryFindMany.mock.calls[0]![0].where.idempotencyKey.in).toEqual([
      'trial-ending:missed:2026-03-11',
      'trial-ending:reminded:2026-03-11'
    ])
    expect(result).toMatchObject({ success: true, dispatchedCount: 1, skippedCount: 1 })
  })

  it('reminds nobody whose access goes on after the trial (CW-750)', async () => {
    const trialEndsAt = new Date('2026-03-11T12:00:00Z')
    userFindMany.mockResolvedValue([
      trialUser('partner', trialEndsAt),
      { ...trialUser('lifetime', trialEndsAt), subscriptionStatus: 'CONTRIBUTOR' },
      trialUser('trial-only', trialEndsAt)
    ])
    getActivePromotionalGrant.mockImplementation(async (userId: string) =>
      userId === 'partner' ? { tier: 'SUPPORTER', endsAt: new Date('2026-06-01T00:00:00Z') } : null
    )

    const result = await runAt('2026-03-10T09:00:00Z')

    expect(sentKeys()).toEqual(['trial-ending:trial-only:2026-03-11'])
    // Asks for the grant that counts when the trial ends, not for one that is over by then.
    expect(getActivePromotionalGrant).toHaveBeenCalledWith('partner', trialEndsAt)
    expect(result).toMatchObject({ dispatchedCount: 1, skippedCount: 2 })
  })

  it('uses the same idempotency key when a failed run is retried', async () => {
    userFindMany.mockResolvedValue([trialUser('user-1', new Date('2026-03-12T12:00:00Z'))])
    dispatchTask.mockRejectedValueOnce(new Error('queue down')).mockResolvedValue({ id: 'run' })

    await expect(runAt('2026-03-10T09:00:00Z')).rejects.toThrow('failed for 1 of 1 users')
    await expect(runAt('2026-03-10T09:00:02Z')).resolves.toMatchObject({ dispatchedCount: 1 })

    expect(sentKeys()).toEqual(['trial-ending:user-1:2026-03-12', 'trial-ending:user-1:2026-03-12'])
  })
})
