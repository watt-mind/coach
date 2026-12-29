import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { prisma } from '../../../../../server/utils/db'
import { requireAuth } from '../../../../../server/utils/auth-guard'

const queryState = vi.hoisted(() => ({
  query: { months: '12' } as Record<string, string>,
  profiles: [] as any[]
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async () => queryState.profiles[0]),
    getDefault: vi.fn(async () => queryState.profiles.find((profile) => profile.isDefault) ?? null)
  }
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user', ftp: 280, timezone: 'UTC' })
}))
vi.mock('h3', () => ({
  defineEventHandler: (handler: unknown) => handler,
  getQuery: () => queryState.query,
  createError: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../../server/utils/shared-lock', () => ({
  getFailFastRedis: vi.fn().mockResolvedValue(null)
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    metricHistory: { findMany: vi.fn(async () => []) },
    workoutStreamV2: { findMany: vi.fn() },
    workoutStream: { findMany: vi.fn() }
  }
}))

describe('FTP stream storage compatibility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryState.query = { months: '12' }
    queryState.profiles = []
    vi.stubGlobal('defineRouteMeta', vi.fn())
  })

  it.each(['v2', 'v1', 'absent'])('estimates and validates with %s streams', async (storage) => {
    const workout = { id: 'ride', date: new Date(), durationSec: 7200, averageWatts: 180 }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([workout] as any)
    const updatedAt = new Date('2026-03-01T00:00:00Z')
    const rows = [{ workoutId: 'ride', watts: Array(1200).fill(320), updatedAt }]
    vi.mocked(prisma.$queryRaw).mockImplementation((async (sql: any) => {
      const text = String(sql?.strings?.join('') ?? '')
      if (text.includes('array_to_json'))
        return storage === 'v2'
          ? rows.map((row) => ({ ...row, watts: JSON.stringify(row.watts) }))
          : []
      if (text.includes('WorkoutStreamV2')) {
        return storage === 'v2' ? [{ workoutId: 'ride', updatedAt }] : []
      }
      if (text.includes('WorkoutStream')) {
        return storage === 'v1' ? [{ workoutId: 'ride', updatedAt }] : []
      }
      return []
    }) as any)
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValue(
      storage === 'v2' ? (rows as any) : []
    )
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue(
      storage === 'v1' ? (rows as any) : []
    )
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default
    const result = await handler({} as any)
    expect(result.estimatedData[0]?.estimatedFtp).toBe(storage === 'absent' ? 180 : 304)
    expect(result.freshness.state).toBe(storage === 'absent' ? 'unknown' : 'fresh')
    expect(workoutRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({
        includeDuplicates: false,
        orderBy: { date: 'asc' },
        select: expect.objectContaining({
          id: true,
          date: true,
          ftp: true,
          durationSec: true,
          normalizedPower: true,
          averageWatts: true
        })
      })
    )
    const reads = vi
      .mocked(prisma.$queryRaw)
      .mock.calls.filter(([sql]) => String((sql as any).sql).includes('array_to_json'))
    expect(prisma.workoutStreamV2.findMany).not.toHaveBeenCalled()
    if (storage === 'absent') {
      expect(reads).toHaveLength(0)
    } else {
      expect(reads).toHaveLength(1)
    }
    for (const [, options] of vi.mocked(workoutRepository.getForUser).mock.calls) {
      expect(options).not.toHaveProperty('include.streams')
    }
  })

  it('leaves a cleared FTP unset and keeps the recorded history (CW-1527)', async () => {
    vi.mocked(requireAuth).mockResolvedValueOnce({ id: 'user', ftp: null, timezone: 'UTC' } as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { id: 'ride', type: 'Ride', date: new Date(), ftp: 250, durationSec: 60 }
    ] as any)
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default as any

    const result = await handler({})

    expect(result.summary.currentFTP).toBeNull()
    expect(result.data.map((point: any) => point.ftp)).toEqual([250])
    expect(result.freshness.state).toBe('unknown')
  })

  it('leaves runs out unless they are asked for (CW-1406)', async () => {
    const date = new Date()
    date.setMonth(date.getMonth() - 2)
    const workouts = [
      { id: 'ride', type: 'Ride', date, durationSec: 7200, ftp: 250, averageWatts: 180 },
      {
        id: 'run',
        type: 'Run',
        source: 'intervals',
        date,
        durationSec: 7200,
        ftp: 390,
        averageWatts: 350
      }
    ]
    vi.mocked(workoutRepository.getForUser).mockResolvedValue(workouts as any)
    vi.mocked(prisma.$queryRaw).mockResolvedValue([])
    const { default: handler } =
      await import('../../../../../server/api/performance/ftp-evolution.get')
    const all = await handler({} as any)
    expect(all.data.map((point: any) => point.ftp)).toEqual([250, 280])
    expect(all.estimatedData.map((point: any) => point.estimatedFtp)).toEqual([180])

    queryState.query = { months: '12', sport: 'Run' }
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([workouts[1]] as any)
    const runs = await handler({} as any)
    expect(runs.data[0]?.ftp).toBe(390)
  })

  it('estimates from elapsed time when power is recorded every 5 s and skips short workouts from stream query', async () => {
    const longRide = {
      id: 'ride',
      date: new Date(),
      durationSec: 1200,
      ftp: 275,
      title: 'FTP Test'
    }
    const shortRide = {
      id: 'short-ride',
      date: new Date(),
      durationSec: 600,
      elapsedTimeSec: 600,
      averageWatts: 250
    }
    const updatedAt = new Date('2026-03-01T00:00:00Z')
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([longRide, shortRide] as any)
    vi.mocked(prisma.$queryRaw).mockImplementation((async (sql: any) => {
      const text = String(sql?.strings?.join('') ?? '')
      if (text.includes('array_to_json'))
        return [
          {
            workoutId: 'ride',
            watts: JSON.stringify(Array(240).fill(320)),
            time: JSON.stringify(Array.from({ length: 240 }, (_, i) => i * 5)),
            updatedAt
          }
        ]
      if (text.includes('WorkoutStreamV2')) return [{ workoutId: 'ride', updatedAt }]
      return []
    }) as any)
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default

    const result = await handler({} as any)

    expect(result.estimatedData[0]?.estimatedFtp).toBe(304)
    expect(result.freshness.state).toBe('fresh')
    const reads = vi
      .mocked(prisma.$queryRaw)
      .mock.calls.filter(([sql]) => String((sql as any).sql).includes('array_to_json'))
    expect(reads).toHaveLength(1)
    expect((reads[0]![0] as any).values).toEqual(['ride'])
  })

  it('skips power stream queries when includeEstimates=false', async () => {
    queryState.query = { months: '12', includeEstimates: 'false' }
    const ride = {
      id: 'ride',
      date: new Date(),
      durationSec: 3600,
      ftp: 275,
      title: 'FTP Test'
    }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([ride] as any)
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default

    const result = await handler({} as any)

    expect(result.data.length).toBeGreaterThan(0)
    expect(result.estimatedData).toEqual([])
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
    expect(prisma.workoutStreamV2.findMany).not.toHaveBeenCalled()
    expect(prisma.workoutStream.findMany).not.toHaveBeenCalled()
  })

  const estimate = async (workouts: any[], streams: any[] = []) => {
    const updatedAt = new Date('2026-03-01T00:00:00Z')
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce(workouts)
    vi.mocked(prisma.$queryRaw).mockImplementation((async (sql: any) => {
      const text = String(sql?.strings?.join('') ?? '')
      if (text.includes('array_to_json'))
        return streams.map((stream) => ({
          ...stream,
          watts: JSON.stringify(stream.watts),
          updatedAt
        }))
      return text.includes('WorkoutStreamV2')
        ? streams.map(({ workoutId }) => ({ workoutId, updatedAt }))
        : []
    }) as any)
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default
    return (await handler({} as any)) as any
  }

  it('estimates from the measured best efforts, not the summary of a surging ride', async () => {
    // 20 minutes at 260 W within an hour at 210 W or less.
    const watts = [...Array(1200).fill(260), ...Array(2400).fill(185)]
    const ride = {
      id: 'ride',
      date: new Date(),
      durationSec: 3600,
      normalizedPower: 290,
      averageWatts: 210
    }

    const result = await estimate([ride], [{ workoutId: 'ride', watts }])

    expect(result.estimatedData[0].estimatedFtp).toBe(247)
    expect(result.freshness.state).toBe('unknown')
  })

  it('does not take normalized power for a steady effort without streams', async () => {
    const ride = {
      id: 'ride',
      date: new Date(),
      durationSec: 3600,
      normalizedPower: 290,
      averageWatts: 210
    }

    const result = await estimate([ride])

    expect(result.estimatedData[0].estimatedFtp).toBe(210)
  })

  it('includes the whole last day of a shorter month in the local FTP history', async () => {
    vi.useFakeTimers({ now: new Date('2027-03-31T19:00Z') })
    queryState.query = { months: '1', includeEstimates: 'false' }
    vi.mocked(requireAuth).mockResolvedValueOnce({
      id: 'user',
      timezone: 'America/Los_Angeles'
    } as any)
    const result = await estimate([
      { type: 'Ride', date: new Date('2027-02-28T07:59Z'), ftp: 200 },
      { type: 'Ride', date: new Date('2027-02-28T08:00Z'), ftp: 230 }
    ]).finally(() => vi.useRealTimers())

    expect(result.summary.startingFTP).toBe(230)
  })

  it('counts FTP freshness by local days across the spring clock change', async () => {
    vi.useFakeTimers({ now: new Date('2027-03-15T07:30Z') })
    vi.mocked(requireAuth).mockResolvedValueOnce({
      id: 'user',
      timezone: 'America/Los_Angeles',
      ftp: 250
    } as any)
    const result = await estimate([
      {
        id: 'ride',
        type: 'Ride',
        date: new Date('2027-03-14T08:30Z'),
        ftp: 250,
        durationSec: 3600,
        averageWatts: 250
      }
    ]).finally(() => vi.useRealTimers())

    expect(result.context.daysSinceConfiguredChange).toBe(1)
    expect(result.freshness.daysSinceValidation).toBe(1)
  })

  it('files rides under the month of the athlete, not of UTC', async () => {
    vi.useFakeTimers({ now: new Date('2026-04-15T12:00:00Z') })
    vi.mocked(requireAuth).mockResolvedValueOnce({
      id: 'user',
      timezone: 'America/Los_Angeles'
    } as any)
    // The evening of March 31 in Los Angeles.
    const ride = {
      id: 'ride',
      date: new Date('2026-04-01T03:00:00Z'),
      durationSec: 3600,
      ftp: 250,
      averageWatts: 200
    }

    const result = await estimate([ride]).finally(() => vi.useRealTimers())

    expect(result.data[0]).toMatchObject({
      monthKey: '2026-03',
      month: 'Mar 2026',
      day: '2026-03-31'
    })
    expect(result.estimatedData[0]).toMatchObject({ monthKey: '2026-03', month: 'Mar 2026' })
  })

  it('filters by the chosen sport alone, like the other Performance charts', async () => {
    queryState.query = { months: '12', sport: 'Ride' }

    await estimate([])

    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({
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
        }
      })
    )
  })

  it('charts a run against the running threshold, not the cycling FTP (CW-1423)', async () => {
    queryState.query = { months: '12', sport: 'Run' }
    queryState.profiles = [{ ftp: 300, types: ['Run'], source: 'intervals' }]
    const date = new Date()
    date.setMonth(date.getMonth() - 2)
    // The cycling FTP, stored by an earlier calculation
    const run = { id: 'run', type: 'Run', date, durationSec: 3600, ftp: 280, averageWatts: 250 }

    const result = await estimate([run])

    expect(result.data.map((point: any) => point.ftp)).toEqual([300])
    expect(result.summary.currentFTP).toBe(300)
    expect(result.freshness.state).toBe('unknown')
  })

  it('falls back to the average where the power stream is shorter (CW-1423)', async () => {
    const ride = { id: 'ride', date: new Date(), durationSec: 3600, averageWatts: 220 }

    const result = await estimate([ride], [{ workoutId: 'ride', watts: Array(600).fill(230) }])

    expect(result.estimatedData[0].estimatedFtp).toBe(220)
  })

  it('keeps the day of each FTP change, with statistics still by month (CW-1431)', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') })
    const ride = (id: string, day: string, ftp: number) => ({
      id,
      date: new Date(`${day}T10:00:00Z`),
      ftp,
      durationSec: 600
    })

    const result = await estimate([
      ride('a', '2026-11-01', 200),
      ride('b', '2026-12-01', 280),
      ride('c', '2026-12-20', 280)
    ]).finally(() => vi.useRealTimers())

    expect(result.data.map((point: any) => [point.day, point.ftp])).toEqual([
      ['2026-11-01', 200],
      ['2026-12-01', 280],
      ['2026-12-20', 280]
    ])
    expect(result.summary.dataPoints).toBe(2)
  })

  it('has no start limit for all time (CW-1431)', async () => {
    queryState.query = { months: '3650' }

    await estimate([])

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.startDate).toEqual(
      new Date(0)
    )
  })

  it('takes the start, peak and floor from every value, not one per month (CW-1458)', async () => {
    queryState.query = { months: 'ALL', includeEstimates: 'false' }
    const ride = (id: string, date: string, ftp: number) => ({
      id,
      type: 'Ride',
      date: new Date(date),
      durationSec: 3600,
      ftp
    })
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      ride('a', '2026-01-05T12:00:00Z', 250),
      ride('b', '2026-01-12T12:00:00Z', 320),
      ride('c', '2026-01-19T12:00:00Z', 260),
      ride('d', '2026-02-02T12:00:00Z', 200)
    ] as any)
    const { default: handler } =
      await import('../../../../../server/api/performance/ftp-evolution.get')

    const { summary } = await handler({} as any)

    expect(summary).toMatchObject({
      startingFTP: 250,
      peakFTP: 320,
      floorFTP: 200,
      currentFTP: 280
    })
  })
})

describe('FTP evolution of the last days', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryState.profiles = []
    vi.stubGlobal('defineRouteMeta', vi.fn())
  })

  it('covers the asked days only and reports an unchanged FTP as 0', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['Date'] })
    queryState.query = { days: '7', includeEstimates: 'false' }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { id: 'ride', type: 'Ride', date: new Date('2026-12-24T10:00:00Z'), ftp: 280 }
    ] as any)

    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default
    const result = await handler({} as any).finally(() => vi.useRealTimers())

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]).toMatchObject({
      startDate: new Date('2026-12-20T00:00:00Z')
    })
    expect(result.summary.improvement).toBe(0)
  })

  it('compares nothing when only the setting of today is known', async () => {
    queryState.query = { days: '90', includeEstimates: 'false' }
    vi.mocked(requireAuth).mockResolvedValueOnce({ id: 'user', ftp: 250, timezone: 'UTC' } as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([])
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default

    const { summary } = await handler({} as any)

    expect(summary).toMatchObject({ currentFTP: 250, startingFTP: null, improvement: null })
  })

  it('starts three months back on the last day of a month that lacks the date', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-05-31T12:00:00Z') })
    queryState.query = { months: '3', includeEstimates: 'false' }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([])
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default

    await handler({} as any)

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.startDate).toEqual(
      new Date('2026-02-28T00:00:00Z')
    )
    vi.useRealTimers()
  })

  it('dates a change made by hand on its own day, not on the day of the request', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T12:00:00Z') })
    queryState.query = { months: '12', includeEstimates: 'false' }
    vi.mocked(requireAuth).mockResolvedValueOnce({ id: 'user', ftp: 240, timezone: 'UTC' } as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { id: 'ride', type: 'Ride', date: new Date('2026-10-01T10:00:00Z'), ftp: 220 }
    ] as any)
    vi.mocked(prisma.metricHistory.findMany).mockResolvedValueOnce([
      { value: 240, date: new Date('2026-10-02T10:00:00Z') }
    ] as any)
    const handler = (await import('../../../../../server/api/performance/ftp-evolution.get'))
      .default

    const result = await handler({} as any).finally(() => vi.useRealTimers())

    expect(result.context.lastConfiguredChangeDate).toEqual(new Date('2026-10-02T10:00:00Z'))
    expect(result.context.daysSinceConfiguredChange).toBe(87)
    expect(result.data.map((point: any) => [point.day, point.ftp])).toEqual([
      ['2026-10-01', 220],
      ['2026-10-02', 240],
      ['2026-12-28', 240]
    ])
  })
})
