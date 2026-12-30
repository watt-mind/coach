import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/workouts/streams.post'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => undefined)
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { findMany: vi.fn(), streams: vi.fn(), settings: vi.fn() }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'me' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: mocks.findMany } }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findManyByWorkoutIds: mocks.streams,
    findSeriesByWorkoutIds: mocks.streams
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: mocks.settings,
    forActivityType: (all: any[], type: string) => all.find((s) => s.types.includes(type))
  }
}))

const call = (body: Record<string, unknown>) => (handler as any)({ body })
const ids = (count: number) => Array.from({ length: count }, (_, i) => `w-${i}`)

describe('POST /api/workouts/streams limits', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findMany.mockResolvedValue([{ id: 'w-0', type: 'Run', user: {} }])
    mocks.settings.mockResolvedValue([])
    const time = Array.from({ length: 25000 }, (_, i) => i)
    mocks.streams.mockResolvedValue(new Map([['w-0', { id: 's', workoutId: 'w-0', time }]]))
  })

  it('accepts 500 workouts and refuses 501 without reading any', async () => {
    await expect(call({ workoutIds: ids(500) })).resolves.toHaveLength(1)
    mocks.findMany.mockClear()

    await expect(call({ workoutIds: ids(501) })).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.findMany).not.toHaveBeenCalled()
  })

  it.each([
    [undefined, 2000],
    [150, 150],
    [1_000_000, 10000],
    [0.5, 1]
  ])('returns for points %s at most %s samples', async (points, expected) => {
    const [stream] = await call({ workoutIds: ['w-0'], points })

    expect(stream.time).toHaveLength(expected)
  })

  it('keeps the first and the last sample of a long recording', async () => {
    const [stream] = await call({ workoutIds: ['w-0'], points: 150 })

    expect(stream.time[0]).toBe(0)
    expect(stream.time.at(-1)).toBe(24999)
  })

  it('limits calendar reads to verified workouts and the zone series', async () => {
    await call({ workoutIds: ids(2), zonesOnly: true })
    expect(mocks.streams).toHaveBeenCalledWith(
      ['w-0'],
      ['hrZoneTimes', 'powerZoneTimes', 'heartrate', 'watts', 'time', 'extrasMeta'],
      { numericJson: true }
    )
  })
  it('preserves thirteen hours of coverage without counting a recording pause', async () => {
    const time = Array.from({ length: 46800 }, (_, i) => i + (i >= 22000 ? 1800 : 0))
    mocks.streams.mockResolvedValue(new Map([['w-0', { workoutId: 'w-0', time }]]))
    const [row] = await call({ workoutIds: ['w-0'], points: 150, zonesOnly: true })
    expect(row.sampleSeconds).toHaveLength(150)
    expect(row.sampleSeconds.reduce((a: number, b: number) => a + b, 0)).toBe(46800)
    expect(row.sampleSeconds[1]).toBeGreaterThan(300)
  })
  it('reads no route or speed for a heart rate chart', async () => {
    await call({ workoutIds: ['w-0'], keys: ['hrZoneTimes', 'heartrate', 'watts', 'time'] })

    expect(mocks.streams).toHaveBeenCalledWith(['w-0'], {
      series: ['hrZoneTimes', 'heartrate', 'watts', 'time']
    })
  })

  it('reads the optional series that are asked for', async () => {
    await call({ workoutIds: ['w-0'], keys: ['time', 'cadence', 'lapSplits', 'latlng'] })

    expect(mocks.streams).toHaveBeenCalledWith(['w-0'], { fields: ['cadence', 'lapSplits'] })
  })

  it('reads where the power meter was off for the times in power zones', async () => {
    await call({ workoutIds: ['w-0'], keys: ['powerZoneTimes'] })

    expect(mocks.streams).toHaveBeenCalledWith(['w-0'], {
      series: ['powerZoneTimes', 'time', 'watts', 'extrasMeta']
    })
  })

  it('keeps the clock and distance for mile splits without returning them', async () => {
    mocks.findMany.mockResolvedValue([{ id: 'w-0', type: 'Run', user: { distanceUnits: 'Miles' } }])
    const [row] = await call({ workoutIds: ['w-0'], keys: ['lapSplits'] })
    expect(mocks.streams).toHaveBeenCalledWith(['w-0'], {
      series: ['lapSplits', 'time', 'distance']
    })
    expect(row).not.toHaveProperty('time')
    expect(row).not.toHaveProperty('distance')
  })

  it('reads only requested sensors and the inputs for the requested zones', async () => {
    await call({
      workoutIds: ['w-0'],
      keys: ['cadence', 'hrZoneTimes', 'grade_smooth', 'extrasMeta']
    })
    expect(mocks.streams).toHaveBeenCalledWith(['w-0'], {
      series: ['cadence', 'hrZoneTimes', 'time', 'heartrate']
    })
  })

  describe('times in zones', () => {
    const split = (limit: number) => [
      { name: 'Z1', min: 0, max: limit },
      { name: 'Z2', min: limit + 1, max: 999 }
    ]
    const keys = ['hrZoneTimes', 'powerZoneTimes', 'time']

    beforeEach(() => {
      mocks.settings.mockResolvedValue([
        { types: ['Ride'], hrZones: split(100), powerZones: split(100) },
        { types: ['Run'], hrZones: split(150), powerZones: split(200) }
      ])
    })

    it('counts every sample in the current zones of the sport, also of a day-long recording', async () => {
      // 14 hours: 150 samples of it are more than five minutes apart
      const time = Array.from({ length: 50400 }, (_, i) => i)
      mocks.streams.mockResolvedValue(
        new Map([
          [
            'w-0',
            {
              id: 's',
              workoutId: 'w-0',
              time,
              heartrate: time.map((t) => (t < 100 ? 0 : t < 36000 ? 140 : 160)),
              watts: time.map((t) => (t < 14400 ? 180 : 220)),
              hrZoneTimes: [1, 2, 3, 4, 5],
              powerZoneTimes: [1, 2, 3, 4, 5]
            }
          ]
        ])
      )

      const [stream] = await call({ workoutIds: ['w-0'], keys, points: 150 })

      expect(stream.time).toHaveLength(150)
      expect(stream.hrZoneTimes[0]).toBeCloseTo(35900, -1)
      expect(stream.hrZoneTimes[1]).toBeCloseTo(14400, -1)
      expect(stream.powerZoneTimes[0]).toBeCloseTo(14400, -1)
      expect(stream.powerZoneTimes[1]).toBeCloseTo(36000, -1)
    })

    it('counts the zones of a week in those of the Default profile too', async () => {
      const zones = split(100)
      mocks.settings.mockResolvedValue([
        { types: [], isDefault: true, hrZones: zones, powerZones: [] },
        { types: ['Run'], hrZones: split(150), powerZones: split(200) }
      ])
      const time = Array.from({ length: 600 }, (_, i) => i)
      const row = { workoutId: 'w-0', time, heartrate: time.map(() => 140), watts: time }
      mocks.streams.mockResolvedValue(
        new Map([['w-0', { ...row, hrZoneTimes: null, powerZoneTimes: null }]])
      )

      const [week] = await call({ workoutIds: ['w-0'], zonesOnly: true })
      expect(week.hrZoneTimes[1]).toBe(0)
      expect(week.displayHrZoneTimes[0]).toBe(0)
      expect(week.displayHrZoneTimes[1]).toBeCloseTo(600, -1)
      // Cycling zones say nothing about the power of a run
      expect(week.displayPowerZoneTimes).toEqual([])

      const [other] = await call({ workoutIds: ['w-0'], keys })
      expect(other).not.toHaveProperty('displayHrZoneTimes')
    })

    it('gives a run no power zones when the athlete has none for running', async () => {
      const zones = split(100)
      mocks.settings.mockResolvedValue([
        { types: [], isDefault: true, hrZones: zones, powerZones: zones }
      ])
      const row = { workoutId: 'w-0', time: [0, 1], heartrate: [90, 90], watts: [250, 250] }
      mocks.streams.mockResolvedValue(
        new Map([['w-0', { ...row, hrZoneTimes: null, powerZoneTimes: [0, 2] }]])
      )

      const [stream] = await call({ workoutIds: ['w-0'], keys })

      expect(stream.powerZoneTimes).toEqual([])
    })

    it('keeps the stored times of a workout without readings', async () => {
      const stored = { hrZoneTimes: [10, 20, 0, 0, 0], powerZoneTimes: null }
      mocks.streams.mockResolvedValue(
        new Map([
          ['w-0', { id: 's', workoutId: 'w-0', time: [], heartrate: [], watts: [], ...stored }]
        ])
      )

      const [stream] = await call({ workoutIds: ['w-0'], keys })

      expect(stream).toMatchObject(stored)
    })
  })
})
