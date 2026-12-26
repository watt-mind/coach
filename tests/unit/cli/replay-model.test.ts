import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_WAVE_RANGE_SPAN_DAYS,
  metabolicService,
  waveRangeSpanDays
} from '../../../server/utils/services/metabolicService'
import replayModelCommand from '../../../cli/nutrition/replay-model'

const { closeDb, users } = vi.hoisted(() => ({
  closeDb: vi.fn(),
  users: vi.fn(async () => [{ id: 'user-1', email: 'athlete@example.com' }])
}))
vi.mock('../../../server/utils/db', () => ({
  closeDb,
  prisma: {
    user: { findMany: users },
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
    expect(closeDb).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('replaying the last 91 days'))
  })

  it('only prints each user’s own row for a shared day', async () => {
    users.mockResolvedValueOnce([
      { id: '1', email: 'a@example.invalid' },
      { id: '2', email: 'b@example.invalid' }
    ])
    vi.spyOn(metabolicService, 'getWaveRange').mockResolvedValue({
      points: [{ dateKey: '2026-03-08', level: 50 }],
      workouts: []
    } as any)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await replayModelCommand.parseAsync(['--verbose'], { from: 'user' })
    expect(
      log.mock.calls
        .flat()
        .join(' ')
        .match(/2026-03-08/g)
    ).toHaveLength(2)
  })
})
