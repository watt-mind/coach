import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  session: vi.fn(),
  user: vi.fn(),
  timezone: vi.fn(),
  workouts: vi.fn(),
  findSeries: vi.fn(),
  settings: vi.fn(),
  defaults: vi.fn()
}))
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getQuery: () => mocks.query
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: mocks.timezone } }
}))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: mocks.session }))
vi.mock('../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: { getById: mocks.user }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: mocks.workouts }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findSeriesByWorkoutIds: mocks.findSeries }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: mocks.settings, getDefault: mocks.defaults }
}))

const zones = [{ name: 'Easy', min: 0, max: 300 }]
const event = {} as H3Event
let handler: typeof import('../../../../../server/api/analytics/weekly-zones.get').default

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-11T12:00:00Z'))
  vi.stubGlobal('defineRouteMeta', vi.fn())
  mocks.query = { weeks: '12' }
  mocks.session.mockResolvedValue({ user: { id: 'athlete' } })
  mocks.timezone.mockResolvedValue({ timezone: 'UTC' })
  mocks.user.mockResolvedValue({ ftp: 200, lthr: 160, maxHr: 190 })
  mocks.settings.mockResolvedValue([])
  mocks.defaults.mockResolvedValue({ powerZones: zones, hrZones: zones })
  mocks.workouts.mockResolvedValue([])
  mocks.findSeries.mockImplementation(
    async (ids: string[]) =>
      new Map(
        ids.map((id) => [
          id,
          {
            workoutId: id,
            time: Array.from({ length: 361 }, (_, i) => i),
            watts: Array(361).fill(100),
            heartrate: Array(361).fill(120)
          }
        ])
      )
  )
  handler = (await import('../../../../../server/api/analytics/weekly-zones.get')).default
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('uses the shared five-second clock up to the last heart rate sample', async () => {
  mocks.workouts.mockResolvedValue([{ id: 'ride', date: new Date() }])
  mocks.findSeries.mockResolvedValue(
    new Map([
      [
        'ride',
        { time: Array.from({ length: 721 }, (_, i) => 5 * i), heartrate: Array(720).fill(120) }
      ]
    ])
  )
  expect((await handler(event)).weeks.at(-1)!.hrZones[0]).toBeCloseTo(1)
})

describe('weekly zones local-day upper bound', () => {
  const cases = [
    ['UTC', '2026-11-11T12:00:00Z', '2026-11-11T09:00:00Z', '2026-11-11T23:59:59.999Z'],
    ['Asia/Tokyo', '2026-11-10T23:00:00Z', '2026-11-11T00:00:00Z', '2026-11-11T14:59:59.999Z'],
    [
      'America/Los_Angeles',
      '2026-11-12T02:00:00Z',
      '2026-11-11T17:00:00Z',
      '2026-11-12T07:59:59.999Z'
    ],
    ['Europe/Berlin', '2026-03-29T00:00:00Z', '2026-03-29T07:00:00Z', '2026-03-29T21:59:59.999Z'],
    ['Europe/Berlin', '2026-10-25T00:00:00Z', '2026-10-25T08:00:00Z', '2026-10-25T22:59:59.999Z']
  ]
  for (const weeks of ['12', 'YTD']) {
    it.each(cases)(
      `${weeks}: includes today and last millisecond, excludes tomorrow in %s`,
      async (timezone, now, morning, end) => {
        vi.setSystemTime(new Date(now!))
        mocks.timezone.mockResolvedValue({ timezone })
        mocks.query = { weeks, sport: 'Ride', tags: 'tempo' }
        const records = [morning!, end!, new Date(new Date(end!).getTime() + 1).toISOString()].map(
          (date, i) => ({
            id: String(i),
            date: new Date(date),
            type: i === 1 ? 'GravelRide' : 'Ride',
            tags: ['tempo']
          })
        )
        mocks.workouts.mockImplementation(async (_user, options) =>
          records.filter(
            (w) =>
              w.date >= options.startDate &&
              w.date <= options.endDate &&
              options.where.type.in.includes(w.type) &&
              options.tags.every((tag: string) => w.tags.includes(tag))
          )
        )
        const response = await handler(event)
        expect(mocks.workouts).toHaveBeenCalledWith(
          'athlete',
          expect.objectContaining({
            endDate: new Date(end!),
            where: {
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
            },
            tags: ['tempo'],
            select: { id: true, date: true, ftp: true, type: true }
          })
        )
        expect(mocks.findSeries).toHaveBeenCalledWith(
          records.slice(0, 2).map((r) => r.id),
          ['time', 'watts', 'heartrate', 'extrasMeta', 'powerZoneTimes', 'hrZoneTimes'],
          { numericJson: true }
        )
        expect(response.zoneLabels).toEqual({ power: ['Easy'], hr: ['Easy'] })
        expect(response.weeks.reduce((sum, w) => sum + w.totalDuration, 0)).toBe(0.2)
        expect(response.weeks.reduce((sum, w) => sum + w.powerZones[0]!, 0)).toBeCloseTo(0.2, 1)
        expect(response.weeks.reduce((sum, w) => sum + w.hrZones[0]!, 0)).toBeCloseTo(0.2, 1)
      }
    )
  }
  it('counts untimed samples like the workout chart', async () => {
    mocks.workouts.mockResolvedValue([{ id: 'ride', date: new Date(), type: 'Ride' }])
    mocks.findSeries.mockResolvedValue(
      new Map([['ride', { watts: [0, 120, 180], heartrate: [0, 125, 155] }]])
    )
    const week = (await handler(event)).weeks.at(-1)!
    expect(week.powerZones).toEqual([3 / 3600])
    expect(week.hrZones).toEqual([2 / 3600])
  })
  it('counts imported zone times of a workout without samples (CW-1514)', async () => {
    const two = [
      { name: 'Z1', min: 0, max: 120 },
      { name: 'Z2', min: 121, max: 200 }
    ]
    mocks.defaults.mockResolvedValue({ powerZones: zones, hrZones: two })
    mocks.query = { weeks: '3650' }
    mocks.workouts.mockResolvedValue(
      ['whoop', 'otherZones'].map((id) => ({ id, date: new Date(), type: 'Run' }))
    )
    mocks.findSeries.mockResolvedValue(
      new Map([
        ['whoop', { time: [], heartrate: [], hrZoneTimes: [0, 1800] }],
        ['otherZones', { time: [], heartrate: [], hrZoneTimes: [600, 600, 600] }]
      ])
    )
    expect((await handler(event)).weeks).toMatchObject([
      { hrZones: [0, 0.5], powerZones: [0], totalDuration: 0.5 }
    ])
  })
  it('prefers the samples to imported zone times', async () => {
    mocks.workouts.mockResolvedValue([{ id: 'ride', date: new Date(), type: 'Ride' }])
    mocks.findSeries.mockResolvedValue(
      new Map([['ride', { heartrate: [120, 125, 155], hrZoneTimes: [900] }]])
    )
    expect((await handler(event)).weeks.at(-1)!.hrZones).toEqual([3 / 3600])
  })
  it('keeps zone times too short to show as a tenth of an hour', async () => {
    mocks.workouts.mockResolvedValue([{ id: 'short', date: new Date(), type: 'Ride' }])
    mocks.findSeries.mockResolvedValue(
      new Map([['short', { time: [...Array(121).keys()], heartrate: Array(121).fill(120) }]])
    )

    const response = await handler(event)

    const total = response.weeks.reduce((sum: number, w: any) => sum + w.hrZones[0], 0)
    expect(total).toBeGreaterThan(0)
    expect(total).toBeLessThan(0.05)
  })
  it('rejects unauthenticated requests before reading workouts', async () => {
    mocks.session.mockResolvedValue(null)
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 401 })
    expect(mocks.workouts).not.toHaveBeenCalled()
  })
  it('reuses default profile from getByUserId without calling getDefault again', async () => {
    mocks.settings.mockResolvedValue([{ isDefault: true, powerZones: zones, hrZones: zones }])
    await handler(event)
    expect(mocks.defaults).not.toHaveBeenCalled()
  })
  it('preserves all-sport queries and missing-user errors', async () => {
    mocks.query = { sport: 'all' }
    await handler(event)
    expect(mocks.workouts).toHaveBeenCalledWith(
      'athlete',
      expect.objectContaining({ where: undefined })
    )
    mocks.user.mockResolvedValue(null)
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('weekly zones athlete-local buckets (CW-914)', () => {
  const run = async (timezone: string, now: string, weeks: string, dates: string[]) => {
    vi.setSystemTime(new Date(now))
    mocks.timezone.mockResolvedValue({ timezone })
    mocks.query = { weeks }
    const records = dates.map((date, i) => ({ id: String(i), date: new Date(date) }))
    mocks.workouts.mockImplementation(async (_user, options) =>
      records.filter((w) => w.date >= options.startDate && w.date <= options.endDate)
    )
    const response = await handler(event)
    const hours = Object.fromEntries(
      response.weeks.filter((w) => w.totalDuration > 0).map((w) => [w.weekStart, w.totalDuration])
    )
    return { weeks: response.weeks, hours }
  }

  // Local Sunday 23:59:59.999 is already Monday in UTC.
  const sundays = [
    ['2026-03-02', '2026-03-02T04:59:59.999Z'],
    ['2026-03-09', '2026-03-09T03:59:59.999Z'],
    ['2026-10-26', '2026-10-26T03:59:59.999Z'],
    ['2026-11-02', '2026-11-02T04:59:59.999Z']
  ]
  const expected = {
    '2026-02-23': 0.1,
    '2026-03-02': 0.1,
    '2026-10-19': 0.1,
    '2026-10-26': 0.1
  }

  for (const [weeks, count] of [
    ['40', 41],
    ['YTD', 46]
  ] as const) {
    it(`${weeks}: counts late Sunday workouts around both DST changes`, async () => {
      const result = await run(
        'America/New_York',
        '2026-11-11T12:00:00Z',
        weeks,
        sundays.map(([, date]) => date!)
      )

      expect(result.hours).toEqual(expected)
      expect(result.weeks).toHaveLength(count)
    })
  }

  it.each([
    ['America/New_York', '2026-11-09T17:00:00Z', '2026-08-18T04:00:00.000Z'],
    ['Asia/Tokyo', '2026-11-09T03:00:00Z', '2026-08-17T15:00:00.000Z']
  ])('starts the rolling range at local midnight in %s', async (timezone, now, start) => {
    const beforeStart = new Date(new Date(start).getTime() - 1).toISOString()
    const result = await run(timezone, now, '12', [start, beforeStart])

    expect(result.weeks).toHaveLength(13)
    expect(result.weeks[0]!.weekStart).toBe('2026-08-17')
    expect(result.hours).toEqual({ '2026-08-17': 0.1 })
  })

  it('has twelve whole weeks on a Sunday', async () => {
    const result = await run('UTC', '2026-11-15T12:00:00Z', '12', [])

    expect(result.weeks).toHaveLength(12)
    expect(result.weeks[0]!.weekStart).toBe('2026-08-24')
  })

  it('starts YTD on the local year east of UTC', async () => {
    const result = await run('Asia/Tokyo', '2024-01-10T03:00:00Z', 'YTD', ['2023-12-31T15:00:00Z'])

    expect(result.weeks.map((w) => w.weekStart)).toEqual(['2024-01-01', '2024-01-08'])
    expect(result.hours).toEqual({ '2024-01-01': 0.1 })
  })
})

describe('weekly zones heart rate gaps (CW-1129)', () => {
  it('leaves 0 bpm samples out of heart rate zones but keeps 0 W', async () => {
    mocks.workouts.mockResolvedValue([{ id: '1', date: new Date('2026-11-10T09:00:00Z') }])
    mocks.findSeries.mockImplementation(
      async (ids: string[]) =>
        new Map(
          ids.map((id) => [
            id,
            {
              workoutId: id,
              time: Array.from({ length: 721 }, (_, i) => i),
              watts: [1, ...Array(720).fill(0)],
              heartrate: Array.from({ length: 721 }, (_, i) => (i <= 360 ? 120 : 0))
            }
          ])
        )
    )
    const response = await handler(event)
    expect(response.weeks.reduce((sum, w) => sum + w.hrZones[0]!, 0)).toBeCloseTo(0.1, 2)
    expect(response.weeks.reduce((sum, w) => sum + w.powerZones[0]!, 0)).toBeCloseTo(0.2, 1)
  })
})

describe('weekly zones of a channel without readings', () => {
  it('uses the stored heart rate times, not power times counted from zeros', async () => {
    mocks.workouts.mockResolvedValue([{ id: '1', date: new Date('2026-11-10T09:00:00Z') }])
    mocks.findSeries.mockResolvedValue(new Map())
    const zoneCount = (await handler(event)).zoneLabels
    const stored = (length: number) => Array.from({ length }, (_, i) => (i === 0 ? 600 : 0))
    mocks.findSeries.mockResolvedValue(
      new Map([
        [
          '1',
          {
            workoutId: '1',
            time: Array.from({ length: 600 }, (_, i) => i),
            watts: Array(600).fill(0),
            heartrate: Array(600).fill(0),
            hrZoneTimes: stored(zoneCount.hr.length),
            powerZoneTimes: stored(zoneCount.power.length)
          }
        ]
      ])
    )
    const { weeks } = await handler(event)

    expect(weeks.reduce((sum, w) => sum + w.hrZones[0]!, 0)).toBeCloseTo(1 / 6)
    expect(weeks.reduce((sum, w) => sum + w.powerZones[0]!, 0)).toBe(0)
  })
})

describe('weekly zones above the top zone (CW-1122)', () => {
  it('counts samples above the top bound in the top zone', async () => {
    mocks.workouts.mockResolvedValue([{ id: '1', date: new Date('2026-11-10T09:00:00Z') }])
    mocks.findSeries.mockImplementation(
      async (ids: string[]) =>
        new Map(
          ids.map((id) => [
            id,
            {
              workoutId: id,
              time: Array.from({ length: 361 }, (_, i) => i),
              watts: Array(361).fill(900),
              heartrate: Array(361).fill(400)
            }
          ])
        )
    )
    const response = await handler(event)
    expect(response.weeks.reduce((sum, w) => sum + w.powerZones[0]!, 0)).toBeCloseTo(0.1, 2)
    expect(response.weeks.reduce((sum, w) => sum + w.hrZones[0]!, 0)).toBeCloseTo(0.1, 2)
  })
})

it('has no power zones without an FTP (CW-1160)', async () => {
  mocks.user.mockResolvedValue({ ftp: null, lthr: 160, maxHr: 190 })
  mocks.defaults.mockResolvedValue(null)

  const response = await handler(event)
  expect(response.zoneLabels.power).toEqual([])
  expect(response.zoneLabels.hr).not.toEqual([])
})

it('uses the Ride profile for both labels and time in zones of a Cycling recording', async () => {
  mocks.query = { weeks: '12', sport: 'Cycling' }
  mocks.settings.mockResolvedValue([
    { isDefault: true, powerZones: zones, hrZones: zones },
    {
      isDefault: false,
      types: ['Ride'],
      ftp: 210,
      powerZones: [
        { name: 'Recovery', min: 0, max: 90 },
        { name: 'Endurance', min: 91, max: 180 }
      ],
      hrZones: [
        { name: 'Low', min: 0, max: 110 },
        { name: 'Tempo', min: 111, max: 150 }
      ]
    }
  ])
  mocks.workouts.mockResolvedValue([{ id: 'ride', date: new Date(), type: 'Cycling' }])
  const result = await handler(event)
  expect(result.zoneLabels).toEqual({ power: ['Recovery', 'Endurance'], hr: ['Low', 'Tempo'] })
  const week = result.weeks.at(-1)!
  expect(week.powerZones[0]).toBe(0)
  expect(week.hrZones[0]).toBe(0)
  expect(week.powerZones[1]).toBeCloseTo(0.1)
  expect(week.hrZones[1]).toBeCloseTo(0.1)
})

describe('weekly zones of a skiing type (CW-1189)', () => {
  it('uses the ski profile for the general type Ski', async () => {
    const skiZones = [{ name: 'Ski easy', min: 0, max: 300 }]
    mocks.query = { weeks: '12', sport: 'Ski' }
    mocks.settings.mockResolvedValue([
      { isDefault: false, types: ['NordicSki'], powerZones: skiZones, hrZones: skiZones }
    ])

    expect(JSON.stringify(await handler(event))).toContain('Ski easy')
  })
})

describe('weekly zones without every threshold', () => {
  it('keeps heart rate zones when no power zones are configured', async () => {
    mocks.user.mockResolvedValue({ ftp: null, lthr: null, maxHr: 190 })
    mocks.defaults.mockResolvedValue(null)
    mocks.workouts.mockResolvedValue([{ id: 'w', date: new Date('2026-11-11T09:00:00Z') }])

    const response = await handler(event)

    expect(response.zoneLabels.power).toEqual([])
    expect(response.weeks.at(-1)!.hrZones.reduce((sum, hours) => sum + hours, 0)).toBeGreaterThan(0)
  })

  it('counts elapsed time of a stream sampled every 15 s', async () => {
    mocks.workouts.mockResolvedValue([{ id: 'w', date: new Date('2026-11-11T09:00:00Z') }])
    mocks.findSeries.mockResolvedValue(
      new Map([
        [
          'w',
          {
            workoutId: 'w',
            time: Array.from({ length: 240 }, (_, i) => i * 15),
            watts: Array(240).fill(100),
            heartrate: []
          }
        ]
      ])
    )

    const response = await handler(event)

    expect(response.weeks.at(-1)!.powerZones).toEqual([1])
  })
})

it('begins All Time at the first matching local week, retaining gaps', async () => {
  mocks.query = { weeks: '3650' }
  mocks.timezone.mockResolvedValue({ timezone: 'Asia/Tokyo' })
  mocks.workouts.mockResolvedValue([
    { id: 'b', date: new Date('2026-11-11') },
    { id: 'a', date: new Date('2026-10-25T18:00Z') }
  ])
  const result = await handler(event)
  expect(mocks.workouts.mock.calls[0]![1].startDate).toBeUndefined()
  expect(result.weeks.map((w) => w.weekStart)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09'])
  mocks.workouts.mockResolvedValue([])
  expect((await handler(event)).weeks).toEqual([])
})

describe('weekly zones sport profile and all time (CW-1431)', () => {
  const run = (heartrate: number) =>
    mocks.findSeries.mockImplementation(
      async (ids: string[]) =>
        new Map(
          ids.map((id) => [
            id,
            { time: [...Array(3601).keys()], heartrate: Array(3601).fill(heartrate) }
          ])
        )
    )

  it('uses the Run profile for a trail run, as the activity itself does', async () => {
    const hr = (split: number) => [
      { name: 'Z1', min: 0, max: split },
      { name: 'Z2', min: split + 1, max: 250 }
    ]
    mocks.settings.mockResolvedValue([
      { isDefault: true, hrZones: hr(140) },
      { types: ['Run'], hrZones: hr(150) }
    ])
    mocks.query = { sport: 'TrailRun' }
    mocks.workouts.mockResolvedValue([{ id: 'trail', date: new Date(), type: 'TrailRun' }])
    run(145)

    const response = await handler(event)

    const hours = response.weeks.at(-1)!.hrZones
    expect(hours[0]).toBeCloseTo(1)
    expect(hours[1]).toBe(0)
  })

  it('does not fill years of empty weeks after a badly dated workout', async () => {
    mocks.query = { weeks: '3650' }
    mocks.workouts.mockResolvedValue([
      { id: 'bad', date: new Date('1970-01-01T00:00:00Z') },
      { id: 'first', date: new Date('2026-10-05T10:00:00Z') },
      { id: 'last', date: new Date('2026-10-26T10:00:00Z') }
    ])
    run(120)

    const response = await handler(event)

    expect(response.weeks.map((w: any) => w.weekStart)).toEqual([
      '1969-12-29',
      '2026-10-05',
      '2026-10-12',
      '2026-10-19',
      '2026-10-26',
      '2026-11-02',
      '2026-11-09'
    ])
  })

  it('never holds the samples of thousands of activities at once', async () => {
    mocks.query = { weeks: '3650' }
    mocks.workouts.mockResolvedValue(
      Array.from({ length: 1050 }, (_, i) => ({
        id: String(i),
        date: new Date('2026-11-09T10:00Z')
      }))
    )

    const response = await handler(event)

    const batches = mocks.findSeries.mock.calls.map(([ids]) => ids)
    expect(Math.max(...batches.map((ids) => ids.length))).toBeLessThanOrEqual(100)
    expect(new Set(batches.flat()).size).toBe(1050)
    expect(response.weeks[0]!.powerZones[0]).toBeCloseTo((1050 * 361) / 3600)
  })
})

it('does not chart running watts against cycling zones, even in all sports', async () => {
  const bike = { isDefault: true, ftp: 200, powerZones: zones, hrZones: zones }
  mocks.settings.mockResolvedValue([bike, { types: ['Run'], lthr: 165 }])
  mocks.workouts.mockResolvedValue([{ id: 'run', date: new Date(), type: 'TrailRun' }])
  mocks.query = { sport: 'Run' }
  const run = await handler(event)
  expect(run.zoneLabels.power).toEqual([])
  expect(run.weeks.at(-1)!.hrZones.some((hours) => hours > 0)).toBe(true)

  mocks.query = { sport: 'all' }
  const week = (await handler(event)).weeks.at(-1)!
  expect(week.powerZones).toEqual([0])
  expect(week.hrZones[0]).toBeGreaterThan(0)

  mocks.settings.mockResolvedValue([bike, { types: ['Run'], ftp: 300 }])
  mocks.query = { sport: 'Run' }
  expect((await handler(event)).weeks.at(-1)!.powerZones[0]).toBeGreaterThan(0)
})

it('counts recorded indoor power against the normal zone boundaries', async () => {
  mocks.query = { weeks: '12', sport: 'VirtualRide' }
  mocks.settings.mockResolvedValue([
    {
      types: ['VirtualRide'],
      indoorFtp: 240,
      ftp: 260,
      powerZones: [
        { name: 'Easy', min: 0, max: 104 },
        { name: 'Steady', min: 105, max: 250 }
      ]
    }
  ])
  mocks.workouts.mockResolvedValue([{ id: 'trainer', date: new Date(), type: 'VirtualRide' }])
  const result = await handler(event)
  expect(result.weeks.at(-1)!.powerZones[0]).toBeCloseTo(0.1)
  expect(result.weeks.at(-1)!.powerZones[1]).toBe(0)
})

it('computes sample coverage once for duration, power and heart rate', async () => {
  const time = [0, 5, 10, 300, 305]
  const map = vi.spyOn(time, 'map')
  mocks.workouts.mockResolvedValue([{ id: 'ride', date: new Date(), type: 'Ride' }])
  mocks.findSeries.mockResolvedValue(
    new Map([['ride', { time, watts: Array(5).fill(100), heartrate: Array(5).fill(120) }]])
  )
  const week = (await handler(event)).weeks.at(-1)!
  expect(week.hrZones[0]).toBeCloseTo(25 / 3600, 6)
  expect(week.powerZones).toEqual(week.hrZones)
  expect(map.mock.calls.length).toBeLessThanOrEqual(2)
})
