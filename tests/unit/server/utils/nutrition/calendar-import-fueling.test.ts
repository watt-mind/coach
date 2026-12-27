import { beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshFuelingAfterCalendarImport } from '../../../../../server/utils/nutrition/calendar-import-fueling'
import { refreshStoredFuelingPlans } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'

const db = vi.hoisted(() => ({ planned: [] as any[], races: [] as any[], enabled: true }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findMany: vi.fn(async () => [...db.planned]) },
    event: { findMany: vi.fn(async () => [...db.races]) }
  }
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => db.enabled
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn(),
  refreshFuelingAfterImport: vi.fn()
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: async () => 'UTC'
}))

const row = (id: string, day: string, extra = {}) => ({
  id,
  date: new Date(`${day}T00:00:00Z`),
  ...extra
})
const refreshed = () => {
  const dates = vi.mocked(refreshStoredFuelingPlans).mock.calls.flatMap(([, days]) => days)
  return [...new Set(dates.map((date) => date!.toISOString().slice(0, 10)))].sort()
}

beforeEach(() => {
  vi.clearAllMocks()
  db.enabled = true
  db.planned = [row('same', '2026-08-01'), row('moved', '2026-08-02'), row('gone', '2026-08-04')]
  db.races = [row('race', '2026-08-10', { expectedDuration: 3 })]
})

describe('refreshFuelingAfterCalendarImport (CW-1511)', () => {
  const change = async () => {
    db.planned = [row('same', '2026-08-01'), row('moved', '2026-08-03')]
    db.races = [row('race', '2026-08-10', { expectedDuration: 5 })]
  }

  it('refreshes the days of moved, removed and changed sessions and races', async () => {
    await refreshFuelingAfterCalendarImport('u1', 'Test', change)
    expect(refreshed()).toEqual(['2026-08-02', '2026-08-03', '2026-08-04', '2026-08-10'])
  })

  it('refreshes them after a webhook of Intervals.icu', async () => {
    vi.spyOn(IntervalsService, '_handleWebhookEvent').mockImplementation(async () => {
      await change()
      return { handled: true, message: '' }
    })
    await IntervalsService.processWebhookEvent('u1', 'CALENDAR_UPDATED', {})
    expect(refreshed()).toHaveLength(4)
  })

  it('refreshes what a failed import saved, and passes its error on', async () => {
    const failing = async () => {
      await change()
      throw new Error('provider down')
    }
    await expect(refreshFuelingAfterCalendarImport('u1', 'Test', failing)).rejects.toThrow(
      'provider down'
    )
    expect(refreshed()).toHaveLength(4)
  })

  it('does nothing without a change, or without nutrition tracking', async () => {
    await refreshFuelingAfterCalendarImport('u1', 'Test', async () => {})
    db.enabled = false
    await refreshFuelingAfterCalendarImport('u1', 'Test', change)
    expect(refreshed()).toEqual([])
  })
})
