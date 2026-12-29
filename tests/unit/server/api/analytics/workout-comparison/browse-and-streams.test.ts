import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { performanceSportTypes } from '../../../../../../shared/sport-family'

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  groupBy: vi.fn(async (): Promise<unknown[]> => []),
  findUnique: vi.fn(),
  streams: vi.fn()
}))

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'me', email: 'me@example.com' })
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findMany: mocks.findMany, groupBy: mocks.groupBy },
    user: { findUnique: mocks.findUnique }
  }
}))
vi.mock('../../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { getAthleteNamesForCoach: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../../../../../server/utils/analyticsScope', () => ({
  assertWorkoutComparisonAccess: vi.fn(async (_userId: string, ids: string[]) => ids)
}))
vi.mock('../../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findSeriesByWorkoutIds: mocks.streams }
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

  it('preserves the source and only exposes the zero-load decision', async () => {
    body = {}
    mocks.findMany.mockResolvedValue([
      {
        id: 'ride',
        source: 'garmin',
        tss: 0,
        hrLoad: 48,
        manuallyEditedFields: ['tss'],
        tssEstimate: null
      }
    ])
    expect((await browse()).workouts).toEqual([
      { id: 'ride', source: 'garmin', tss: 0, hrLoad: 48, tssEdited: true }
    ])
  })

  it.each([
    [
      'Ride',
      {
        in: performanceSportTypes('Ride')
      }
    ],
    ['Run', { in: performanceSportTypes('Run') }],
    ['TrackRide', 'TrackRide'],
    ['EMountainBikeRide', 'EMountainBikeRide'],
    ['all', undefined]
  ])('browses %s using the same filter as Performance', async (type, filter) => {
    mocks.findMany.mockResolvedValue([])
    body = { type }
    await browse()
    expect(mocks.findMany.mock.calls[0]![0].where.type).toEqual(filter)
  })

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

  it('offers the sports and sources of every match, not of the listed ones alone', async () => {
    mocks.findMany.mockResolvedValue([])
    const group = (type: string, source: string, count: number, date: string) => ({
      type,
      source,
      _count: { _all: count },
      _max: { date: new Date(date) }
    })
    mocks.groupBy.mockResolvedValue([
      group('Swim', 'garmin', 1, '2014-01-01'),
      group('Run', 'strava', 80, '2026-01-01')
    ])

    body = {}
    expect(await browse()).toMatchObject({
      total: 81,
      types: ['Run', 'Swim'],
      sources: ['strava', 'garmin']
    })

    body = { type: 'Swim' }
    expect(await browse()).toMatchObject({
      total: 1,
      types: ['Run', 'Swim'],
      sources: ['garmin']
    })
    expect(mocks.groupBy.mock.lastCall).toEqual([
      expect.objectContaining({ where: expect.not.objectContaining({ type: 'Swim' }) })
    ])
  })

  it('rejects a date that does not exist', async () => {
    body = { endDate: '2026-02-31' }

    await expect(browse()).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('compared streams', () => {
  it('omits missing elevations while preserving readings below sea level', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    mocks.findMany.mockResolvedValue(['a', 'b'].map((id) => ({ id, title: 'Ride', date: 0 })))
    mocks.streams.mockResolvedValue(
      new Map([
        ['a', { time: [0, 1, 2, 3], altitude: [-12, 0, 0, -11] }],
        ['b', { time: [0, 1], altitude: [0, 0] }]
      ])
    )
    body = {
      comparison: { type: 'workouts', mode: 'stream', workoutIds: ['a', 'b'], field: 'altitude' }
    }

    const { datasets } = await (handler as any)({})

    expect(datasets.map((set: any) => set.data)).toEqual([
      [
        { x: 0, y: -12 },
        { x: 3, y: -11 }
      ]
    ])
  })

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

  it('leaves out heart rate dropouts without moving the other samples', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    mocks.findMany.mockResolvedValue(['a', 'b'].map((id) => ({ id, title: 'Ride', date: 0 })))
    mocks.streams.mockResolvedValue(
      new Map([
        ['a', { time: [0, 1, 2, 3], heartrate: [120, 0, null, 140] }],
        ['b', { time: [0, 1], heartrate: [0, 0] }]
      ])
    )
    body = {
      comparison: { type: 'workouts', mode: 'stream', workoutIds: ['a', 'b'], field: 'heartrate' }
    }

    const { datasets } = await (handler as any)({})

    expect(datasets.map((set: any) => set.data)).toEqual([
      [
        { x: 0, y: 120 },
        { x: 3, y: 140 }
      ]
    ])
  })

  it('leaves out the time without a power meter, but no real zeros', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    const streams = { time: [0, 1, 2, 3], watts: [200, 0, 0, 180] }
    mocks.findMany.mockResolvedValue(['a', 'b'].map((id) => ({ id, title: 'Ride', date: 0 })))
    mocks.streams.mockResolvedValue(
      new Map<string, object>([
        ['a', { ...streams, extrasMeta: { powerReadings: { gaps: [[2, 2]] } } }],
        ['b', streams]
      ])
    )
    body = { comparison: { type: 'workouts', mode: 'stream', workoutIds: ['a', 'b'] } }

    const { datasets } = await (handler as any)({})

    expect(datasets.map((set: any) => set.data.map((point: any) => point.y))).toEqual([
      [200, 0, 180],
      [200, 0, 0, 180]
    ])
    expect(mocks.streams.mock.lastCall![1]).toEqual(['time', 'watts', 'extrasMeta'])
  })

  it('breaks comparison lines across sensor outages and pauses even on a distance axis', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    mocks.findMany.mockResolvedValue(['a', 'b'].map((id) => ({ id, title: 'Ride', date: 0 })))
    mocks.streams.mockResolvedValue(
      new Map([
        [
          'a',
          {
            time: [0, 1, 2, 3, 70, 71],
            distance: [0, 5, 10, 15, 15, 20],
            heartrate: [120, 122, 123, 123, 100, 110]
          }
        ],
        [
          'b',
          {
            time: [0, 10, 20, 30, 40, 50, 60],
            distance: [0, 50, 100, 150, 200, 250, 300],
            heartrate: [120, 0, 0, 0, 0, 150, 152]
          }
        ]
      ])
    )
    body = {
      comparison: {
        type: 'workouts',
        mode: 'stream',
        workoutIds: ['a', 'b'],
        field: 'heartrate',
        alignment: 'distance'
      }
    }

    const { datasets } = await (handler as any)({})

    expect(datasets[0].outages).toEqual([[3, 4]])
    expect(datasets[1].outages).toEqual([[0, 1]])
    expect(datasets[1].pointRadius).toEqual([3, 0, 0])
  })

  it('keeps brief sensor readings and efforts between sampling points on long rides', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    const time = Array.from({ length: 72001 }, (_, i) => i)
    const sprint = (t: number) => t >= 600 && t < 630
    mocks.findMany.mockResolvedValue(['a', 'b'].map((id) => ({ id, title: 'Ride', date: 0 })))
    mocks.streams.mockResolvedValue(
      new Map([
        ['a', { time, heartrate: time.map((t) => (sprint(t) ? 160 : 0)) }],
        ['b', { time, heartrate: time.map((t) => (sprint(t) ? 160 : 120)) }]
      ])
    )
    body = {
      comparison: { type: 'workouts', mode: 'stream', workoutIds: ['a', 'b'], field: 'heartrate' }
    }

    const { datasets } = await (handler as any)({})

    expect(datasets[0].data).toHaveLength(30)
    expect(datasets[0].data[0]).toEqual({ x: 600, y: 160 })
    expect(datasets[1].data).toHaveLength(180)
    expect(datasets[1].data).toContainEqual(expect.objectContaining({ y: 160 }))
  })

  it('keeps the first and the last sample of a long recording', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/analytics/workout-comparison/streams.post')
    const time = Array.from({ length: 3601 }, (_, i) => i)
    const watts = time.map((second) => (second > 3590 ? 500 : 100))
    mocks.findMany.mockResolvedValue(['a', 'b'].map((id) => ({ id, title: 'Ride', date: 0 })))
    mocks.streams.mockResolvedValue(new Map(['a', 'b'].map((id) => [id, { time, watts }])))
    body = {
      comparison: {
        type: 'workouts',
        mode: 'stream',
        workoutIds: ['a', 'b'],
        alignment: 'percent_complete'
      }
    }

    const { data } = (await (handler as any)({})).datasets[0]

    expect(data).toHaveLength(180)
    expect(data[0]).toEqual({ x: 0, y: 100 })
    expect(data.at(-1)).toEqual({ x: 100, y: 500 })
  })
})
