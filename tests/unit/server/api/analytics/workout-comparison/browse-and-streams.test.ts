import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  streams: vi.fn()
}))

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'me', email: 'me@example.com' })
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: mocks.findMany }, user: { findUnique: mocks.findUnique } }
}))
vi.mock('../../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { getAthleteNamesForCoach: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../../../../../server/utils/analyticsScope', () => ({
  assertWorkoutComparisonAccess: vi.fn(async (_userId: string, ids: string[]) => ids)
}))
vi.mock('../../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findManyByWorkoutIds: mocks.streams }
}))

let body: unknown
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('readBody', async () => body)
  vi.stubGlobal('createError', (options: object) => Object.assign(new Error('http'), options))
})
afterEach(() => vi.unstubAllGlobals())

describe('workout browser date filters', () => {
  async function browse() {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/browse.post')
    return (handler as any)({})
  }

  it("covers whole days in the user's timezone, end day included", async () => {
    mocks.findUnique.mockResolvedValue({ timezone: 'America/Los_Angeles' })
    mocks.findMany.mockResolvedValue([])
    body = { startDate: '2026-07-20', endDate: '2026-07-22' }

    await browse()

    expect(mocks.findMany.mock.calls[0]?.[0].where.date).toEqual({
      gte: new Date('2026-07-20T07:00:00Z'),
      lte: new Date('2026-07-23T06:59:59.999Z')
    })
  })

  it('rejects a date that does not exist', async () => {
    body = { endDate: '2026-02-31' }

    await expect(browse()).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('compared streams', () => {
  it('returns speed in km/h', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    const workout = { title: 'Ride', date: '2026-07-20T10:00:00Z', user: { name: 'Me' } }
    mocks.findMany.mockResolvedValue([
      { id: 'a', ...workout },
      { id: 'b', ...workout }
    ])
    mocks.streams.mockResolvedValue(
      new Map([
        ['a', { time: [0, 1], velocity: [10, 5] }],
        ['b', { time: [0, 1], velocity: [2.5, 0] }]
      ])
    )
    body = {
      comparison: { type: 'workouts', mode: 'stream', workoutIds: ['a', 'b'], field: 'velocity' }
    }

    const result = await (handler as any)({})

    expect(result.datasets.map((set: any) => set.data.map((point: any) => point.y))).toEqual([
      [36, 18],
      [9, 0]
    ])
  })
})
