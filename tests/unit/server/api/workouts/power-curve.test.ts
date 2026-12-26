import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {}
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findWattsByWorkoutIds: vi.fn(),
    findPowerVersionsByWorkoutIds: vi.fn(
      async (ids: string[]) => new Map(ids.map((id) => [id, '1']))
    )
  }
}))

vi.mock('../../../../../server/utils/date', async () => {
  const actual = await vi.importActual<typeof import('../../../../../server/utils/date')>(
    '../../../../../server/utils/date'
  )
  return { ...actual, getUserTimezone: vi.fn().mockResolvedValue('UTC') }
})

const getHandler = async () =>
  (await import('../../../../../server/api/workouts/power-curve.get')).default

/** A 10-minute ride at a flat `watts`, long enough to populate every duration bucket up to 10m. */
const steadyRide = (watts: number, seconds = 700) => ({
  watts: Array.from({ length: seconds }, () => watts),
  time: Array.from({ length: seconds }, (_, i) => i)
})

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000)

describe('GET /api/workouts/power-curve', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(new Map())
  })

  it('rejects unauthenticated requests', async () => {
    const handler = await getHandler()
    vi.mocked(getServerSession).mockResolvedValue(null as any)

    await expect(handler({ query: {} } as any)).rejects.toMatchObject({ statusCode: 401 })
  })

  it('builds the curve from streams resolved through the repository (V2-aware read path)', async () => {
    // Regression guard for CW-377: the handler used to read the legacy
    // `streams` relation via a Prisma include, which returns nothing for
    // athletes whose power data only exists in WorkoutStreamV2.
    const handler = await getHandler()
    const workouts = [{ id: 'workout-1', date: daysAgo(10) }]
    vi.mocked(workoutRepository.getForUser).mockResolvedValue(workouts as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([['workout-1', steadyRide(250)]])
    )

    const result = await handler({ query: { days: 90 } } as any)

    expect(result.current.length).toBeGreaterThan(0)
    expect(result.allTime.length).toBeGreaterThan(0)
    expect(result.current.find((p: any) => p.duration === 300)?.watts).toBe(250)
    expect(result.current.find((p: any) => p.duration === 600)?.watts).toBe(250)
    // No effort is long enough to fill the 20m+ buckets.
    expect(result.current.find((p: any) => p.duration === 1200)).toBeUndefined()
  })

  it('never asks the repository for the raw `streams` relation', async () => {
    const handler = await getHandler()

    await handler({ query: { days: 90 } } as any)

    for (const call of vi.mocked(workoutRepository.getForUser).mock.calls) {
      expect((call[1] as any)?.include).toBeUndefined()
      expect((call[1] as any)?.select).toEqual({ id: true, date: true })
    }
  })

  it('resolves workouts and streams once for the union of the current and all-time sets', async () => {
    const handler = await getHandler()
    const recent = { id: 'workout-recent', date: daysAgo(10) }
    const old = { id: 'workout-old', date: daysAgo(400) }

    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([recent, old] as any)

    await handler({ query: { days: 90 } } as any)

    expect(workoutRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(workoutStreamRepository.findWattsByWorkoutIds).toHaveBeenCalledTimes(1)
    expect(workoutStreamRepository.findWattsByWorkoutIds).toHaveBeenCalledWith(
      ['workout-recent', 'workout-old'],
      { numericJson: true }
    )
  })

  it('returns empty curves when the athlete has no power data at all', async () => {
    const handler = await getHandler()
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { id: 'workout-1', date: daysAgo(5) }
    ] as any)

    const result = await handler({ query: { days: 90 } } as any)

    expect(result.current).toEqual([])
    expect(result.allTime).toEqual([])
  })

  it('reports an all-time best above the current period without inflating the current curve', async () => {
    const handler = await getHandler()
    const recent = { id: 'workout-recent', date: daysAgo(10) }
    const old = { id: 'workout-old', date: daysAgo(400) }

    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([recent, old] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([
        ['workout-recent', steadyRide(250)],
        ['workout-old', steadyRide(320)]
      ])
    )

    const result = await handler({ query: { days: 90 } } as any)

    expect(result.current.find((p: any) => p.duration === 300)?.watts).toBe(250)
    expect(result.allTime.find((p: any) => p.duration === 300)?.watts).toBe(320)
  })

  it('marks a duration stale when nothing in the last two years came near the all-time best', async () => {
    const handler = await getHandler()
    const old = { id: 'workout-old', date: daysAgo(400) }

    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([old] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([['workout-old', steadyRide(320)]])
    )

    const result = await handler({ query: { days: 90 } } as any)

    expect(result.current).toEqual([])
    const allTime300 = result.allTime.find((p: any) => p.duration === 300)
    expect(allTime300?.watts).toBe(320)
    expect(allTime300?.freshnessState).toBe('stale')
    expect(allTime300?.daysSince).toBeGreaterThanOrEqual(399)
  })

  it('does not report a duration as fresh just because the athlete rode recently (CW-380)', async () => {
    // Regression guard for CW-380: the all-time curve was built with no
    // reference best, so every workout validated against its own value and
    // `lastValidatingDate` collapsed to the date of the most recent ride with
    // power. That date then leaked into the current curve as the fallback, so a
    // near-best effort a year ago plus an easy ride last week rendered `fresh`.
    const handler = await getHandler()
    const recent = { id: 'workout-recent', date: daysAgo(7) }
    const old = { id: 'workout-old', date: daysAgo(400) }

    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([recent, old] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([
        ['workout-recent', steadyRide(250)],
        ['workout-old', steadyRide(320)]
      ])
    )

    const result = await handler({ query: { days: 90 } } as any)

    // The all-time curve describes recency of a near-best effort, not of riding.
    const allTime300 = result.allTime.find((p: any) => p.duration === 300)
    expect(allTime300?.watts).toBe(320)
    expect(allTime300?.daysSince).toBeGreaterThanOrEqual(399)
    expect(allTime300?.freshnessState).toBe('stale')

    // 250W is below 97% of the 320W all-time best, so the current period holds no
    // validating effort and must not inherit a "fresh" state from the fallback.
    const current300 = result.current.find((p: any) => p.duration === 300)
    expect(current300?.watts).toBe(250)
    expect(current300?.freshnessState).not.toBe('fresh')
    expect(current300?.freshnessState).toBe('stale')
    expect(current300?.daysSince).toBeGreaterThanOrEqual(399)
  })

  it('keeps a duration fresh when a recent effort is within the validation threshold (CW-380)', async () => {
    const handler = await getHandler()
    const recent = { id: 'workout-recent', date: daysAgo(7) }
    const old = { id: 'workout-old', date: daysAgo(400) }

    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([recent, old] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([
        ['workout-recent', steadyRide(315)], // 98.4% of the 320W all-time best
        ['workout-old', steadyRide(320)]
      ])
    )

    const result = await handler({ query: { days: 90 } } as any)

    const current300 = result.current.find((p: any) => p.duration === 300)
    expect(current300?.freshnessState).toBe('fresh')
    expect(current300?.daysSince).toBeLessThanOrEqual(8)

    // The all-time curve sees the same validating effort, so it is fresh too.
    const allTime300 = result.allTime.find((p: any) => p.duration === 300)
    expect(allTime300?.freshnessState).toBe('fresh')
    expect(allTime300?.daysSince).toBeLessThanOrEqual(8)
  })

  it('measures all-time freshness against the all-time best, not each workout in isolation (CW-380)', async () => {
    // Only the all-time curve is exercised here (no current-period workouts), so
    // a regression cannot hide behind the current curve's own validation pass.
    const handler = await getHandler()
    const workouts = [
      { id: 'workout-peak', date: daysAgo(500) },
      { id: 'workout-easy', date: daysAgo(3) }
    ]

    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce(workouts as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([
        ['workout-peak', steadyRide(400)],
        ['workout-easy', steadyRide(180)]
      ])
    )

    const result = await handler({ query: { days: 90 } } as any)

    const allTime300 = result.allTime.find((p: any) => p.duration === 300)
    expect(allTime300?.watts).toBe(400)
    expect(allTime300?.lastValidatingDate?.getTime()).toBe(workouts[0].date.getTime())
    expect(allTime300?.freshnessState).toBe('stale')
  })

  it('reads elapsed seconds, not sample counts, from 5 s recordings', async () => {
    const handler = await getHandler()
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { id: 'workout-1', date: daysAgo(5) }
    ] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([
        [
          'workout-1',
          { watts: Array(12).fill(300), time: Array.from({ length: 12 }, (_, i) => i * 5) }
        ]
      ])
    )

    const result = await handler({ query: { days: 90 } } as any)

    expect(result.current.find((p: any) => p.duration === 60)?.watts).toBe(300)
    expect(result.current.find((p: any) => p.duration === 120)).toBeUndefined()
  })

  // Returns the rides that fall inside the queried date range, as the repository would.
  // The period is passed in `path`, which is what h3's getQuery reads.
  const mockRides = (rides: Array<{ id: string; date: Date; watts: number }>) => {
    vi.mocked(workoutRepository.getForUser).mockImplementation(
      async (_userId: string, options: any) =>
        rides.filter((ride) => !options.startDate || ride.date >= options.startDate) as any
    )
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map(rides.map((ride) => [ride.id, steadyRide(ride.watts)]))
    )
  }
  const watts300 = (curve: any[]) => curve.find((p: any) => p.duration === 300)?.watts

  it('widens the all-time curve to a selected period longer than two years (CW-655)', async () => {
    const handler = await getHandler()
    mockRides([
      { id: 'workout-recent', date: daysAgo(10), watts: 250 },
      { id: 'workout-old', date: daysAgo(1000), watts: 320 }
    ])

    const result = await handler({ path: '/?days=3650' } as any)

    expect(watts300(result.current)).toBe(320)
    expect(watts300(result.allTime)).toBe(320)
  })

  it('counts a best from years before a short selected period as the all-time best', async () => {
    const handler = await getHandler()
    mockRides([
      { id: 'workout-recent', date: daysAgo(10), watts: 300 },
      { id: 'workout-old', date: daysAgo(1100), watts: 350 }
    ])

    const result = await handler({ path: '/?days=90' } as any)

    expect(watts300(result.current)).toBe(300)
    expect(watts300(result.allTime)).toBe(350)
  })

  it('counts a best of more than ten years ago as the all-time best', async () => {
    const handler = await getHandler()
    mockRides([
      { id: 'workout-recent', date: daysAgo(10), watts: 300 },
      { id: 'workout-old', date: daysAgo(4000), watts: 350 }
    ])

    const result = await handler({ path: '/?days=90' } as any)

    expect(watts300(result.current)).toBe(300)
    expect(watts300(result.allTime)).toBe(350)
  })

  it('finds older rides whose summary has no watts', async () => {
    const handler = await getHandler()

    await handler({ path: '/?days=90&sport=Ride' } as any)

    const { where } = vi.mocked(workoutRepository.getForUser).mock.calls[0]![1] as any
    expect(where).toEqual({
      type: {
        in: [
          'Ride',
          'VirtualRide',
          'GravelRide',
          'MountainBikeRide',
          'EBikeRide',
          'EMountainBikeRide',
          'TrackRide'
        ]
      }
    })
  })
})

describe('GET /api/workouts/power-curve all time (CW-1431)', () => {
  it('counts rides older than ten years in the period curve', async () => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { id: 'old', date: daysAgo(4000) },
      { id: 'new', date: daysAgo(3) }
    ] as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValue(
      new Map([
        ['old', steadyRide(400)],
        ['new', steadyRide(250)]
      ]) as any
    )
    const handler = await getHandler()

    const result = (await handler({ path: '/?days=3650' } as any)) as any

    expect(result.current.find((point: any) => point.duration === 300).watts).toBe(400)
  })
})
