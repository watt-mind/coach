import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_WAVE_RANGE_SPAN_DAYS,
  metabolicService,
  waveRangeSpanDays
} from '../../../server/utils/services/metabolicService'
import replayModelCommand from '../../../cli/nutrition/replay-model'

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findMany: async () => [{ id: 'user-1', email: 'athlete@example.com' }] },
    nutrition: { findMany: async () => [] },
    $disconnect: async () => {}
  }
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: async () => 'UTC'
}))

describe('replay-model --days', () => {
  afterEach(() => vi.restoreAllMocks())

  it('replays the longest allowed window, and says so, when asked for more', async () => {
    const getWaveRange = vi
      .spyOn(metabolicService, 'getWaveRange')
      .mockResolvedValue({ points: [], workouts: [] } as any)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await replayModelCommand.parseAsync(['athlete@example.com', '--days', '180'], { from: 'user' })

    const [, start, end] = getWaveRange.mock.calls[0]!
    expect(waveRangeSpanDays(start, end)).toBe(MAX_WAVE_RANGE_SPAN_DAYS)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('replaying the last 91 days'))
  })
})
