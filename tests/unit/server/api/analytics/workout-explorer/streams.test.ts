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
  sportSettingsRepository: { getForActivityType: vi.fn(), getDefault: vi.fn() }
}))

vi.mock('../../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: {
    // No history here, so the day's FTP is the one in the owner's settings.
    findFtpForDate: vi.fn(async (userId: string, _date: Date, type: string) => {
      const { sportSettingsRepository } =
        await import('../../../../../../server/utils/repositories/sportSettingsRepository')
      return (await sportSettingsRepository.getForActivityType(userId, type))?.ftp ?? null
    })
  }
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

  it("measures W' balance against the FTP of the ride's day (CW-1458)", async () => {
    vi.mocked(getAccessibleWorkout).mockResolvedValue({
      id: 'w-1',
      userId: 'athlete',
      type: 'Ride',
      ftp: 200,
      wPrime: 20000,
      date: new Date('2025-03-10T00:00:00Z')
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: 300 } as any)
    vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
      streams: { time: Array.from({ length: 61 }, (_, i) => i), watts: Array(61).fill(250) }
    } as any)

    const result = await (handler as any)({
      body: {
        analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1', field: 'w_balance' }
      }
    })

    const balance = result.datasets[0].data.at(-1).y
    expect(balance).toBeGreaterThanOrEqual(16900)
    expect(balance).toBeLessThanOrEqual(17100)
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

  async function chartOf(streams: object, analysis: object = {}, type = 'Run') {
    vi.mocked(getAccessibleWorkout).mockResolvedValue({
      id: 'w-1',
      userId: 'athlete',
      title: 'Run',
      type,
      wPrime: 15000,
      date: new Date('2026-12-25T04:00:00Z'),
      user: { name: 'Athlete', timezone: 'America/Los_Angeles' }
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      ftp: 250,
      isDefault: true
    } as any)
    vi.mocked(attachStreamToWorkout).mockImplementationOnce(
      async (workout: any) => ({ ...workout, streams }) as any
    )
    return (handler as any)({
      body: { analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1', ...analysis } }
    })
  }

  const ys = (dataset: any) => dataset.data.map((point: any) => point.y)

  it('shows no cycling threshold on a run without its own (CW-1406)', async () => {
    const result = await chartOf({ time: [0, 1], watts: [300, 310] })
    expect(result.annotations).toEqual([])
  })

  it.each(['decoupling_ratio', 'power_hr_ratio', 'w_balance', 'torque'])(
    'reports %s as unavailable without power',
    async (field) => {
      const result = await chartOf(
        { time: [0, 1, 2], heartrate: [120, 130, 140], cadence: [80, 80, 80] },
        { field }
      )

      expect(result.datasets).toEqual([])
      expect(result.unsupportedReason).toContain('was available')
    }
  )

  it('shows no power where the meter was off, but real zeros', async () => {
    const streams = { time: [0, 1, 2, 3], watts: [200, 0, 0, 0] }
    const extrasMeta = { powerReadings: { gaps: [[2, 3]] } }

    const measured = await chartOf({ ...streams, extrasMeta })
    expect(ys(measured.datasets[0])).toEqual([200, 0, null, null])
    expect(vi.mocked(attachStreamToWorkout).mock.lastCall![1]!.series).toContain('extrasMeta')
    // Stored before the gaps were kept
    expect(ys((await chartOf(streams)).datasets[0])).toEqual([200, 0, 0, 0])
  })

  it.each([
    ['Ride', [31.8, 31.8]],
    ['Run', undefined],
    ['Rowing', undefined]
  ])('charts the torque of a %s only when it was made at a crank', async (type, expected) => {
    const streams = { time: [0, 1], watts: [300, 300], cadence: [90, 90] }
    const result = await chartOf(streams, { field: 'torque' }, type)

    expect(result.datasets[0] && ys(result.datasets[0])).toEqual(expected)
  })

  it("starts the W' balance from the capacity of the workout, like the activity page", async () => {
    const streams = { time: [0, 1], watts: [350, 350] }
    const result = await chartOf(streams, { field: 'w_balance' }, 'Ride')

    expect(ys(result.datasets[0])).toEqual([14900, 14800])
  })

  it('cuts a percent range by elapsed time', async () => {
    const result = await chartOf(
      { time: [0, 1, 2, 9, 10], heartrate: [120, 130, 140, 150, 160] },
      {
        field: 'heartrate',
        alignment: 'percent_complete',
        range: { start: 24, end: 92, alignment: 'percent_complete' }
      }
    )

    expect(result.datasets[0].data.map((point: any) => point.x)).toEqual([90])
  })

  it('keeps every reading while the distance stands still', async () => {
    const result = await chartOf(
      {
        time: [0, 1, 2, 3, 4],
        distance: [0, 5, 5, 5, 10],
        heartrate: [120, 130, 140, 150, 160],
        latlng: [1, 2, 3, 4, 5].map((n) => [n, n])
      },
      { field: 'heartrate', alignment: 'distance' }
    )

    expect(ys(result.datasets[0])).toEqual([120, 130, 140, 150, 160])
    expect(result.datasets[0].data.map((point: any) => point.lat)).toEqual([1, 2, 3, 4, 5])
    expect(ys(result.datasets[1])).toEqual([120, 125, 130, 135, 140])
  })

  it('keeps the rest of the heart rate overlay when power ends halfway', async () => {
    const result = await chartOf(
      { time: [0, 5, 10, 15, 20], watts: [200, 190, 185], heartrate: [130, 135, 140, 145, 150] },
      { fields: ['watts', 'heartrate'], alignment: 'percent_complete' },
      'Ride'
    )

    expect(ys(result.datasets[0])).toEqual([200, 190, 185, null, null])
    expect(result.datasets[1].data.at(-1)).toEqual({ x: 100, y: 150 })
  })

  it('leaves heart rate dropouts out of the line and its average', async () => {
    const result = await chartOf(
      { time: [0, 1, 2, 3], heartrate: [120, 0, null, 140] },
      { field: 'heartrate' }
    )

    expect(ys(result.datasets[0])).toEqual([120, null, null, 140])
    expect(ys(result.datasets[1])).toEqual([120, 120, 120, 130])
  })

  it('samples a long recording with a dropout and keeps the gap', async () => {
    const time = Array.from({ length: 1000 }, (_, i) => i)
    const heartrate = time.map((second) => (second >= 400 && second < 600 ? 0 : 140))
    const result = await chartOf({ time, heartrate }, { field: 'heartrate', limit: 50 })

    expect(result.datasets[0].data).toHaveLength(50)
    expect(new Set(ys(result.datasets[0]))).toEqual(new Set([140, null]))
  })

  it('has no chart for a heart rate stream without readings', async () => {
    const result = await chartOf({ time: [0, 1], heartrate: [0, 0] }, { field: 'heartrate' })

    expect(result.datasets).toEqual([])
    expect(result.unsupportedReason).toContain('was available')
  })

  it("dates the legend in the athlete's time zone and charts run cadence in steps", async () => {
    const result = await chartOf({ time: [0, 1], cadence: [83, 85] }, { field: 'cadence' })

    expect(result.datasets[0].label).toContain('Dec 24')
    expect(ys(result.datasets[0])).toEqual([166, 170])
  })
})

it('averages the readings of the last 30 seconds, however far apart they are', async () => {
  vi.mocked(getAccessibleWorkout).mockResolvedValue({
    id: 'w-1',
    userId: 'athlete',
    type: 'Ride',
    date: new Date('2026-03-10T00:00:00Z')
  } as any)
  vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
    id: 'w-1',
    type: 'Ride',
    date: new Date('2026-03-10T00:00:00Z'),
    streams: { time: [0, 10, 20, 30, 40, 50], watts: [100, 100, 100, 300, 300, 300] }
  } as any)

  const result = await (handler as any)({
    body: { analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1' } }
  })

  expect(result.datasets[1].data.at(-1).y).toBe(300)
})

it('counts only the part of the oldest reading that lies inside the 30 seconds', async () => {
  vi.mocked(getAccessibleWorkout).mockResolvedValue({
    id: 'w-1',
    userId: 'athlete',
    type: 'Ride',
    date: new Date('2026-03-10T00:00:00Z')
  } as any)
  vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
    id: 'w-1',
    type: 'Ride',
    date: new Date('2026-03-10T00:00:00Z'),
    streams: { time: [0, 20, 40], watts: [100, 100, 300] }
  } as any)

  const result = await (handler as any)({
    body: { analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1' } }
  })

  expect(result.datasets[1].data.at(-1).y).toBe(233)
})

it('shows no descent to sea level where the altitude is missing', async () => {
  vi.mocked(getAccessibleWorkout).mockResolvedValue({
    id: 'w-1',
    userId: 'athlete',
    type: 'Ride',
    date: new Date('2026-03-10T00:00:00Z')
  } as any)
  vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
    id: 'w-1',
    type: 'Ride',
    streams: { time: [0, 1, 2, 3], altitude: [500, 0, 500, 1e-9] }
  } as any)

  const result = await (handler as any)({
    body: {
      analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1', field: 'altitude' }
    }
  })

  expect(result.datasets[0].data.map((point: any) => point.y)).toEqual([500, null, 500, 1e-9])
})

describe('POST /api/analytics/workout-explorer/streams gaps', () => {
  beforeEach(() => vi.clearAllMocks())

  const chart = async (streams: Record<string, unknown>, analysis: Record<string, unknown>) => {
    vi.mocked(getAccessibleWorkout).mockResolvedValue({
      id: 'w-1',
      userId: 'athlete',
      type: 'Ride',
      date: new Date('2026-03-10T00:00:00Z')
    } as any)
    vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({ streams } as any)
    return (handler as any)({
      body: { analysis: { type: 'single_workout', mode: 'stream', workoutId: 'w-1', ...analysis } }
    })
  }

  it('breaks the raw and smoothed lines when recording was paused', async () => {
    const time = [0, 1, 2, 122, 123, 124]
    const heartrate = [122, 125, 125, 95, 98, 100]
    const { datasets } = await chart({ time, heartrate }, { field: 'heartrate' })

    expect(datasets.map((set: any) => set.outages)).toEqual([[[2, 3]], [[2, 3]]])
  })

  it('keeps a short outage in a reduced series', async () => {
    const time = Array.from({ length: 1000 }, (_, i) => i)
    const heartrate = time.map((i) => (i === 560 || i === 561 ? 0 : 140))

    const result = await chart({ time, heartrate }, { field: 'heartrate', limit: 10 })

    const [raw] = result.datasets
    const gap = raw.data.findIndex((point: any) => point.y === null)
    expect(gap).toBeGreaterThan(0)
    expect(raw.data[gap - 1].x).toBeLessThan(560)
    expect(raw.data[gap + 1].x).toBeGreaterThan(561)
    expect(result.labels).toHaveLength(raw.data.length)
  })

  it('gives a reading without neighbours a dot', async () => {
    const single = await chart({ time: [0], cadence: [90] }, { field: 'cadence' })
    expect(single.datasets[0].pointRadius).toEqual([3])

    const among = await chart(
      { time: [0, 1, 2, 3, 100, 101, 102], heartrate: [140, 141, 142, 0, 150, 0, 0] },
      { field: 'heartrate' }
    )
    expect(among.datasets[0].pointRadius).toEqual([0, 0, 0, 0, 3, 0, 0])
  })

  it.each([
    ['a lost second', 1, [30], []],
    ['a few lost seconds', 1, [30, 31, 32, 33], []],
    ['a lost sample of a slow recording', 60, [30], []],
    ['every other sample', 5, Array.from({ length: 30 }, (_, i) => i * 2 + 1), []],
    ['a minute without the sensor', 1, Array.from({ length: 60 }, (_, i) => i + 20), [[19, 80]]]
  ])('joins the line across %s unless it is an outage', async (_, interval, lost, outages) => {
    const time = Array.from({ length: 101 }, (_, i) => i * interval)
    const heartrate = time.map((_, i) => ((lost as number[]).includes(i) ? 0 : 140))

    const [raw] = (await chart({ time, heartrate }, { field: 'heartrate' })).datasets
    expect(raw.outages).toEqual(outages)
    expect(raw.pointRadius).toBe(0)
  })

  it('finds an outage between the points of a reduced series', async () => {
    const time = Array.from({ length: 1000 }, (_, i) => i)
    const heartrate = time.map((i) => (i === 200 || (i >= 500 && i < 560) ? 0 : 140))

    const [raw] = (await chart({ time, heartrate }, { field: 'heartrate', limit: 10 })).datasets
    expect(raw.outages).toHaveLength(1)
    const [from, to] = raw.outages[0]
    expect(raw.data[from].x).toBeLessThan(500)
    expect(raw.data[to].x).toBeGreaterThanOrEqual(560)
  })
})
