import { expect, it, vi } from 'vitest'
import {
  formatRecoveryContextForPrompt,
  getRecoveryContextItemsForUser
} from '../../../../../server/utils/services/recoveryContextService'

const { findEvents } = vi.hoisted(() => ({ findEvents: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { athleteJourneyEvent: { findMany: findEvents } }
}))
vi.mock('../../../../../server/utils/services/wellnessEventService', () => ({
  getWellnessEventOverlaysForUser: async () => []
}))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: { getHistoryDetailed: async () => [] }
}))

it('tells an illness and a note from fatigue', async () => {
  findEvents.mockResolvedValue(
    ['WELLNESS_CHECK', 'RECOVERY_NOTE', 'SYMPTOM'].map((eventType, index) => ({
      id: eventType,
      eventType,
      category: 'FATIGUE',
      severity: 6,
      timestamp: new Date(Date.UTC(2026, 6, 9 - index))
    }))
  )

  const items = await getRecoveryContextItemsForUser('user-1', {
    startDate: new Date('2026-07-01'),
    endDate: new Date('2026-07-31'),
    timezone: 'UTC'
  })

  expect(items.map((item) => item.label)).toEqual([
    'Illness 6/10',
    'Recovery Note 6/10',
    'Fatigue 6/10'
  ])
})

it('keeps stored days and converts journey events to the athlete day', () => {
  const item = (kind: string, sourceType: string, at: string, label: string) =>
    ({ kind, sourceType, label, startAt: new Date(at), endAt: new Date(at) }) as any

  const text = formatRecoveryContextForPrompt(
    [
      item('daily_checkin', 'daily_checkin', '2026-07-01T00:00:00Z', 'Daily Check-in'),
      item('journey_event', 'manual_event', '2026-07-02T03:30:00Z', 'Fatigue 8/10')
    ],
    'America/Los_Angeles'
  )

  expect(text).toContain('2026-07-01: [Daily check-in]')
  expect(text).toContain('2026-07-01: [Manual] Fatigue 8/10')
})
