import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import { normalizeWhoopRecovery, resolveWhoopRecoveryDay } from '../../../../server/utils/whoop'

vi.mock('../../../../server/utils/db', () => ({ prisma: { wellness: { findUnique: vi.fn() } } }))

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
  beforeEach(() => vi.resetAllMocks())

  it('is the local day on which the sleep ended', async () => {
    expect(day()).toEqual(new Date('2026-12-25T00:00:00Z'))
    await expect(resolveWhoopRecoveryDay('user-1', recovery, day())).resolves.toEqual(day())
  })

  it('stays on the UTC day when the recovery is already stored there', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      rawJson: { recovery: { cycle_id: 7 } }
    } as any)

    await expect(resolveWhoopRecoveryDay('user-1', recovery, day())).resolves.toEqual(
      new Date('2026-12-24T00:00:00Z')
    )
  })
})
