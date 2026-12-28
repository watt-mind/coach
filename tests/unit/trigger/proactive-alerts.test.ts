import { afterEach, expect, it, vi } from 'vitest'
import { proactiveAlertsCron } from '../../../trigger/proactive-alerts'

const events = vi.hoisted(() => vi.fn())
const recorded = vi.hoisted(() =>
  vi.fn(async (): Promise<object[]> => [{ date: new Date('2026-06-05'), type: 'Ride' }])
)
const planned = vi.hoisted(() => vi.fn(async (): Promise<object[]> => []))
const sources = vi.hoisted(() => vi.fn(async (): Promise<object[]> => []))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/quotas/engine', () => ({
  resolveEffectiveTierForUser: async () => 'PRO'
}))
vi.mock('../../../server/utils/training-stress', () => ({
  getInitialPMCValues: async () => ({ ctl: 0, atl: 0 }),
  calculatePMCForDateRange: async () => []
}))
vi.mock('../../../server/utils/notifications', () => ({
  createUserNotification: async () => ({ id: 'notice' })
}))
vi.mock('../../../server/utils/expo-push', () => ({ sendExpoPushToUser: vi.fn() }))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: {
      findMany: async () => [{ id: 'u', timezone: 'UTC', auditLogs: [], planProposals: [] }]
    },
    wellness: { findMany: async () => [] },
    integration: { findMany: sources },
    calendarNote: { findMany: async () => [] },
    athleteJourneyEvent: { findMany: events },
    auditLog: { create: vi.fn() },
    workout: { findMany: recorded },
    plannedWorkout: {
      findMany: async () => [
        ...['2026-06-08', '2026-06-09'].map((date) => ({
          date: new Date(date),
          type: 'Run',
          durationSec: 3600,
          tss: 100
        })),
        ...(await planned())
      ]
    }
  }
}))

afterEach(() => {
  vi.useRealTimers()
})

it.each([
  ['WELLNESS_CHECK', 0],
  ['SYMPTOM', 1]
] as const)(
  'checks missed sessions against the stored muscle pain type %s',
  async (eventType, sent) => {
    vi.useFakeTimers({ now: new Date('2026-06-10T09:00:00Z') })
    events.mockResolvedValue([
      { timestamp: new Date('2026-06-09'), category: 'MUSCLE_PAIN', eventType }
    ])
    expect(await (proactiveAlertsCron as any).run()).toMatchObject({ checked: 1, failed: 0, sent })
  }
)

it('announces no missed sessions while the source of activities fails', async () => {
  vi.useFakeTimers({ now: new Date('2026-06-10T09:00:00Z') })
  events.mockResolvedValue([])
  sources.mockResolvedValueOnce([{ provider: 'garmin', ingestWorkouts: false, settings: null }])

  expect(await (proactiveAlertsCron as any).run()).toMatchObject({ checked: 1, sent: 0 })
})

it('does not take the recording of a session marked as done for another one', async () => {
  vi.useFakeTimers({ now: new Date('2026-06-10T09:00:00Z') })
  events.mockResolvedValue([])
  const run = { type: 'Run', durationSec: 1800, tss: 25 }
  recorded.mockResolvedValue([{ ...run, date: new Date('2026-06-09T06:00:00Z') }])
  expect(await (proactiveAlertsCron as any).run()).toMatchObject({ checked: 1, sent: 0 })
  planned.mockResolvedValue([{ ...run, date: new Date('2026-06-09'), completed: true }])
  expect(await (proactiveAlertsCron as any).run()).toMatchObject({ checked: 1, sent: 1 })
})
