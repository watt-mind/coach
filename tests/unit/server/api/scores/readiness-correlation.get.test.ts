import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ workouts: vi.fn(), wellness: vi.fn() }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn().mockResolvedValue({ timezone: 'America/Los_Angeles' }) }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: mocks.workouts }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: mocks.wellness }
}))

describe('GET /api/scores/readiness-correlation', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('starts seven days of recovery and training on the same local day', async () => {
    vi.useFakeTimers({ now: new Date('2027-03-15T07:30Z'), toFake: ['Date'] })
    mocks.workouts.mockResolvedValue([])
    mocks.wellness.mockResolvedValue([])
    const handler = (await import('../../../../../server/api/scores/readiness-correlation.get'))
      .default
    await handler({ path: '/?days=7', node: { req: { url: '/?days=7' } } } as any).finally(() =>
      vi.useRealTimers()
    )
    expect(mocks.workouts).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ startDate: new Date('2027-03-09T08:00Z') })
    )
    expect(mocks.wellness).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ startDate: new Date('2027-03-09') })
    )
  })

  it('pairs an evening workout with recovery from the same local day', async () => {
    const date = new Date('2026-06-11T03:00:00Z') // 10 June, 20:00 local
    mocks.workouts.mockResolvedValue([
      { date, tss: 80, type: 'Ride', title: 'Evening ride' },
      { date, trimp: 60, type: 'Ride', title: 'TRIMP only' }
    ])
    mocks.wellness.mockResolvedValue([
      { date: new Date('2026-06-10T00:00:00Z'), recoveryScore: 70, sleepScore: 50 },
      { date: new Date('2026-06-11T00:00:00Z'), recoveryScore: 20, sleepScore: 50 }
    ])

    const handler = (await import('../../../../../server/api/scores/readiness-correlation.get'))
      .default
    const result = await handler({ path: '/', node: { req: { url: '/' } } } as any)

    expect(result.points).toEqual([{ x: 70, y: 80, date, type: 'Ride', title: 'Evening ride' }])
  })
})
