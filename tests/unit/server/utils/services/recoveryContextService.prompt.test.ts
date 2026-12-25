import { expect, it, vi } from 'vitest'
import { formatRecoveryContextForPrompt } from '../../../../../server/utils/services/recoveryContextService'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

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
