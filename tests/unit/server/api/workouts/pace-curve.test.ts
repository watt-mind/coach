import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession } from '../../../../../server/utils/session'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/shared-lock', () => ({ getFailFastRedis: async () => null }))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findDistancesByWorkoutIds: vi.fn(),
    findSeriesVersionsByWorkoutIds: vi.fn(
      async (ids: string[]) => new Map(ids.map((id) => [id, '1']))
    )
  }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC')
}))

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000)

const evenRun = (metersPerSecond: number, seconds: number) => ({
  time: Array.from({ length: seconds + 1 }, (_, i) => i),
  distance: Array.from({ length: seconds + 1 }, (_, i) => i * metersPerSecond)
})

function athleteHas(
  runs: { id: string; type?: string; daysAgo: number; run: ReturnType<typeof evenRun> }[]
) {
  vi.mocked(workoutRepository.getForUser).mockResolvedValue(
    runs.map(({ id, type = 'Run', daysAgo: days }) => ({ id, type, date: daysAgo(days) })) as any
  )
  vi.mocked(workoutStreamRepository.findDistancesByWorkoutIds).mockImplementation(
    async (ids) =>
      new Map(runs.filter(({ id }) => ids.includes(id)).map(({ id, run }) => [id, run]))
  )
}

async function paceCurve(query: Record<string, unknown> = { days: 90 }) {
  const handler = (await import('../../../../../server/api/workouts/pace-curve.get')).default
  return await handler({ query } as any)
}
const at = (points: any[], distance: number) => points.find((p) => p.distance === distance)

describe('GET /api/workouts/pace-curve', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
  })

  it('rejects unauthenticated requests', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as any)
    await expect(paceCurve()).rejects.toMatchObject({ statusCode: 401 })
  })

  it('shows the period next to all time, and how old the last near-best effort is', async () => {
    athleteHas([
      { id: 'easy', daysAgo: 5, run: evenRun(3, 1800) },
      { id: 'near-best', daysAgo: 60, run: evenRun(3.95, 300) },
      { id: 'best', daysAgo: 200, run: evenRun(4, 1300) }
    ])
    const { current, allTime } = await paceCurve()

    expect(at(allTime, 5000)).toMatchObject({ seconds: 1250, daysSince: 200 })
    expect(at(current, 5000)).toMatchObject({
      seconds: 1667,
      daysSince: 200,
      freshnessState: 'stale'
    })
    expect(at(current, 1000)).toMatchObject({
      seconds: 253,
      daysSince: 60,
      freshnessState: 'aging'
    })
    expect(at(allTime, 10000)).toBeUndefined()
  })

  it('shows the same times as the running records', async () => {
    const run = evenRun(3.7, 3000)
    run.distance = run.distance.map((meters, i) => (i > 900 ? meters + (i - 900) * 0.4 : meters))
    athleteHas([{ id: 'run', daysAgo: 5, run }])

    const { allTime } = await paceCurve()
    const records = pbDetectionService.collectCandidates({ type: 'Run', streams: run })
    const record = (type: string) => records.find((r) => r.type === type)?.value

    expect(record('RUN_5K')).toBeGreaterThan(0)
    expect(at(allTime, 1000).seconds).toBe(record('RUN_1K'))
    expect(at(allTime, 1609).seconds).toBe(record('RUN_1MI'))
    expect(at(allTime, 5000).seconds).toBe(record('RUN_5K'))
    expect(at(allTime, 10000).seconds).toBe(record('RUN_10K'))
  })

  it('counts runs only', async () => {
    athleteHas([
      { id: 'run', type: 'TrailRun', daysAgo: 5, run: evenRun(3, 400) },
      { id: 'ride', type: 'Ride', daysAgo: 5, run: evenRun(10, 400) },
      { id: 'brick', type: 'Swimrun', daysAgo: 5, run: evenRun(5, 400) }
    ])
    expect(at((await paceCurve({ days: 90, sport: 'all' })).allTime, 1000).seconds).toBe(333)
    // `Run/Walk` counts for the running records too, so the database must not leave it out
    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.where).toEqual({
      OR: [
        { type: { contains: 'run', mode: 'insensitive' } },
        { type: { contains: 'treadmill', mode: 'insensitive' } }
      ]
    })
    expect((await paceCurve({ days: 90, sport: 'Ride' })).allTime[0].seconds).toBe(133)
  })

  it('is empty without a recorded distance', async () => {
    athleteHas([{ id: 'run', daysAgo: 5, run: { time: [], distance: [] } }])
    expect(await paceCurve()).toMatchObject({ current: [], allTime: [] })
  })
})
