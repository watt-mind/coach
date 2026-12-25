import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { criticalFuelingAlertCron } from '../../../trigger/critical-fueling-alert'

const h = vi.hoisted(() => ({
  candidates: vi.fn(),
  state: vi.fn(),
  check: vi.fn(),
  getUserTimezone: vi.fn(async (userId: string) => userId)
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { error: vi.fn() },
  task: (definition: any) => definition
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: { plannedWorkout: { findMany: h.candidates } }
}))
vi.mock('../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: h.getUserTimezone
}))
vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { getExpectedStartingGlycogen: h.state, checkCriticalAlerts: h.check }
}))

const run = () => (criticalFuelingAlertCron as any).run()

describe('critical-fueling-alert-cron (CW-1134)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 19:10 on 14 July in New York, 01:10 on 15 July in Budapest
    vi.useFakeTimers({ now: new Date('2026-07-14T23:10:00Z') })
    h.candidates.mockResolvedValue([{ userId: 'America/New_York' }, { userId: 'Europe/Budapest' }])
    h.state.mockResolvedValue(12)
  })
  afterEach(() => vi.useRealTimers())

  it('checks tomorrow only for athletes whose local time is in the evening hour', async () => {
    await expect(run()).resolves.toEqual({ success: true, checked: 1, failed: 0 })

    const tomorrow = new Date('2026-07-15T00:00:00Z')
    expect(h.state).toHaveBeenCalledWith('America/New_York', tomorrow, new Date())
    expect(h.check).toHaveBeenCalledExactlyOnceWith('America/New_York', 12, tomorrow)
  })

  it('uses the joined user timezone without calling getUserTimezone', async () => {
    h.candidates.mockResolvedValueOnce([
      { userId: 'user-ny', user: { timezone: 'America/New_York' } },
      { userId: 'user-bud', user: { timezone: 'Europe/Budapest' } }
    ])

    await expect(run()).resolves.toEqual({ success: true, checked: 1, failed: 0 })

    const tomorrow = new Date('2026-07-15T00:00:00Z')
    expect(h.candidates.mock.calls[0]![0].select).toEqual({
      userId: true,
      user: { select: { timezone: true } }
    })
    expect(h.getUserTimezone).not.toHaveBeenCalled()
    expect(h.state).toHaveBeenCalledWith('user-ny', tomorrow, new Date())
    expect(h.check).toHaveBeenCalledExactlyOnceWith('user-ny', 12, tomorrow)
  })

  it('also considers sessions without a start time', async () => {
    await run()

    expect(h.candidates.mock.calls[0]![0].where).not.toHaveProperty('startTime')
  })

  it('reports a failed athlete without throwing', async () => {
    h.state.mockRejectedValueOnce(new Error('simulation failed'))

    await expect(run()).resolves.toEqual({ success: false, checked: 0, failed: 1 })
  })
})
