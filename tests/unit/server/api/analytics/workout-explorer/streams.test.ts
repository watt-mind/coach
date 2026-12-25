import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getAccessibleWorkout } from '../../../../../../server/utils/analyticsScope'
import { sportSettingsRepository } from '../../../../../../server/utils/repositories/sportSettingsRepository'
import handler from '../../../../../../server/api/analytics/workout-explorer/streams.post'
import { attachStreamToWorkout } from '../../../../../../server/utils/repositories/workoutStreamRepository'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
})

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach' }))
}))
vi.mock('../../../../../../server/utils/analyticsScope', () => ({
  getAccessibleWorkout: vi.fn()
}))
vi.mock('../../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: { time: [0, 1], watts: [100, 200] }
  }))
}))
vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn() }
}))

describe('POST /api/analytics/workout-explorer/streams settings owner', () => {
  beforeEach(() => vi.clearAllMocks())

  it('uses the athlete settings for a coach, after the access check on the coach', async () => {
    vi.mocked(getAccessibleWorkout).mockResolvedValue({
      id: 'w-1',
      userId: 'athlete',
      title: 'Ride',
      type: 'Ride',
      date: new Date('2026-03-10T00:00:00Z')
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation(
      async (userId: string) => ({ ftp: userId === 'athlete' ? 220 : 400 }) as any
    )

    const result = await (handler as any)({
      body: { analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1' } }
    })

    expect(result.annotations[0].label).toBe('FTP 220W')
    expect(getAccessibleWorkout).toHaveBeenCalledWith(
      'coach',
      'w-1',
      expect.objectContaining({ select: expect.objectContaining({ userId: true }) })
    )
  })
  it("asks for an FTP instead of assuming one for W' balance", async () => {
    vi.mocked(getAccessibleWorkout).mockResolvedValue({
      id: 'w-1',
      userId: 'athlete',
      type: 'Ride',
      date: new Date('2026-03-10T00:00:00Z')
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: null } as any)

    const result = await (handler as any)({
      body: {
        analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1', field: 'w_balance' }
      }
    })

    expect(result.unsupportedReason).toContain('Set an FTP')
  })

  it('cuts a range in its own unit on a chart with another axis', async () => {
    vi.mocked(getAccessibleWorkout).mockResolvedValue({
      id: 'w-1',
      userId: 'athlete',
      type: 'Ride',
      date: new Date('2026-03-10T00:00:00Z')
    } as any)
    vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
      streams: { time: [0, 10, 20, 30], distance: [0, 100, 200, 300], watts: [1, 2, 3, 4] }
    } as any)

    const result = await (handler as any)({
      body: {
        analysis: {
          type: 'single_workout',
          mode: 'stream',
          workoutId: 'w-1',
          alignment: 'distance',
          range: { start: 10, end: 20, alignment: 'elapsed_time' }
        }
      }
    })

    expect(result.datasets[0].data.map((point: any) => point.x)).toEqual([100, 200])
  })
})
