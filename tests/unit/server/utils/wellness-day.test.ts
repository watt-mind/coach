import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import { normalizeWhoopRecovery, resolveWhoopRecoveryDay } from '../../../../server/utils/whoop'

vi.mock('../../../../server/utils/db', () => ({ prisma: { wellness: { findMany: vi.fn() } } }))

const recovery = {
  cycle_id: 7,
  sleep_id: 's',
  user_id: 1,
  created_at: '2026-12-24T21:30:00Z',
  updated_at: '2026-12-24T21:30:00Z',
  score_state: 'SCORED',
  score: {
    user_calibrating: false,
    recovery_score: 60,
    resting_heart_rate: 50,
    hrv_rmssd_milli: 40
  }
}
const day = () =>
  normalizeWhoopRecovery(recovery, 'user-1', { end: '2026-12-24T21:15:00Z' } as any, 'Asia/Tokyo')!
    .date

describe('the day of a WHOOP recovery', () => {
  const stored = (...rows: [day: string, cycleId: number][]) =>
    vi.mocked(prisma.wellness.findMany).mockResolvedValue(
      rows.map(([date, cycle_id]) => ({
        date: new Date(date),
        rawJson: { recovery: { cycle_id } }
      })) as any
    )
  beforeEach(() => stored())

  it('is the local day on which the sleep ended', async () => {
    expect(day()).toEqual(new Date('2026-12-25T00:00:00Z'))
    await expect(resolveWhoopRecoveryDay('user-1', recovery, day())).resolves.toEqual(day())
  })

  it('stays on the UTC day when the recovery is already stored there', async () => {
    stored(['2026-12-24', 7])

    await expect(resolveWhoopRecoveryDay('user-1', recovery, day())).resolves.toEqual(
      new Date('2026-12-24T00:00:00Z')
    )
  })

  it('stays on its stored day after a change of the timezone', async () => {
    stored(['2026-12-24', 6], ['2026-12-25', 7])

    // Now the UTC day, which belongs to another recovery
    const localDay = new Date('2026-12-24T00:00:00Z')
    await expect(resolveWhoopRecoveryDay('user-1', recovery, localDay)).resolves.toEqual(
      new Date('2026-12-25T00:00:00Z')
    )
  })

  it.each([
    ['+09:00', '2026-12-25'],
    ['-05:00', '2026-12-24'],
    [undefined, '2026-12-25']
  ])('uses the offset %s of the sleep before the profile timezone', (timezone_offset, date) => {
    const sleep = { end: '2026-12-24T21:15:00Z', timezone_offset } as any

    expect(normalizeWhoopRecovery(recovery, 'user-1', sleep, 'Asia/Tokyo')!.date).toEqual(
      new Date(date)
    )
  })
})
