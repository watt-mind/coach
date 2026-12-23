import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getAccessibleWorkout } from '../../../../../../server/utils/analyticsScope'
import { sportSettingsRepository } from '../../../../../../server/utils/repositories/sportSettingsRepository'
import handler from '../../../../../../server/api/analytics/workout-explorer/streams.post'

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
})
