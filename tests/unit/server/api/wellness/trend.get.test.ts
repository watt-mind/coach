import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'

import { requireAuth } from '../../../../../server/utils/auth-guard'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query || {})
vi.stubGlobal('getHeader', (event: any, name: string) => event.headers?.[name])
vi.stubGlobal('getCookie', (event: any, name: string) => event.cookies?.[name])
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    dailyMetric: {
      findMany: vi.fn()
    },
    bodyMeasurementEntry: { findMany: vi.fn(async () => []) },
    wellness: { findMany: vi.fn(async () => []) },
    integration: {
      findUnique: vi.fn()
    },
    $queryRaw: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn()
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/wellness/trend.get')
  return mod.default
}

describe('GET /api/wellness/trend', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([] as any)
  })

  const movedEntry = (
    sourceRefId: string,
    metricKey: string,
    value: number,
    recordedAt: string
  ) => ({
    id: `${sourceRefId}-${metricKey}`,
    userId: 'user-1',
    sourceRefId,
    metricKey,
    value,
    recordedAt: new Date(recordedAt),
    customMetrics: { userEdited: true }
  })
  const withEntries = (entries: object[]) =>
    vi
      .mocked(prisma.bodyMeasurementEntry.findMany)
      .mockImplementation((async ({ where }: any) => (where.id ? [] : entries)) as any)

  it('shows a moved body fat on a day without a record', async () => {
    const handler = await getHandler()
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([] as any)
    withEntries([movedEntry('w-0', 'body_fat_pct', 18, '2026-03-10')])

    try {
      expect(
        await handler({ query: { startDate: '2026-03-05', endDate: '2026-03-11' } } as any)
      ).toEqual([{ date: '2026-03-10', bodyFat: 18 }])
    } finally {
      withEntries([])
    }
  })

  it('does not bring back a cleared HRV from the legacy metrics', async () => {
    const handler = await getHandler()
    const date = new Date('2026-03-09')
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'mon', date, hrv: null }
    ] as any)
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([{ date, hrv: 60 }] as any)
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([
      { date, hrv: null, history: [{ source: 'manual_edit', changedFields: ['hrv'] }] }
    ] as any)

    try {
      expect(
        await handler({ query: { startDate: '2026-03-05', endDate: '2026-03-11' } } as any)
      ).toMatchObject([{ date: '2026-03-09', hrv: null }])
    } finally {
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
    }
  })

  it('keeps both readings when two dates were swapped', async () => {
    const handler = await getHandler()
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'mon', date: new Date('2026-03-09'), weight: 70 },
      { id: 'tue', date: new Date('2026-03-10'), weight: 71 }
    ] as any)
    withEntries([
      movedEntry('mon', 'weight', 70, '2026-03-10'),
      movedEntry('tue', 'weight', 71, '2026-03-09')
    ])
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([
      { userId: 'user-1', date: new Date('2026-03-09') },
      { userId: 'user-1', date: new Date('2026-03-10') }
    ] as any)

    try {
      expect(
        await handler({ query: { startDate: '2026-03-05', endDate: '2026-03-11' } } as any)
      ).toMatchObject([
        { date: '2026-03-09', weight: 71 },
        { date: '2026-03-10', weight: 70 }
      ])
    } finally {
      withEntries([])
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
    }
  })

  it('shows a moved weight on a day without a record, and no zero', async () => {
    const handler = await getHandler()
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'w-1', date: new Date('2026-03-10'), weight: 0 }
    ] as any)
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue([
      {
        userId: 'user-1',
        sourceRefId: 'w-0',
        metricKey: 'weight',
        value: 70,
        recordedAt: new Date('2026-03-11'),
        customMetrics: { userEdited: true }
      }
    ] as any)

    try {
      expect(
        await handler({ query: { startDate: '2026-03-05', endDate: '2026-03-11' } } as any)
      ).toMatchObject([
        { date: '2026-03-10', weight: null },
        { date: '2026-03-11', weight: 70 }
      ])
    } finally {
      vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue([])
    }
  })

  it('converts sleepSecs to hours when wellness sleepHours is null', async () => {
    const handler = await getHandler()

    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      {
        date: new Date('2026-03-11T00:00:00Z'),
        hrv: null,
        restingHr: null,
        sleepHours: null,
        sleepSecs: 27000,
        sleepScore: 82,
        sleepQuality: null,
        recoveryScore: null,
        readiness: null
      }
    ] as any)

    const result = await handler({
      query: {
        startDate: '2026-03-05',
        endDate: '2026-03-11'
      }
    } as any)

    expect(wellnessRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startDate: new Date('2026-03-05'),
        endDate: new Date('2026-03-11'),
        orderBy: { date: 'asc' },
        select: expect.objectContaining({ date: true, sleepHours: true, sleepSecs: true })
      })
    )
    expect(result).toEqual([
      expect.objectContaining({
        date: '2026-03-11',
        hoursSlept: 7.5,
        sleepScore: 82
      })
    ])
  })
  it.each([
    [85, 72, 85],
    [null, 72, 72],
    [0, 72, 0],
    [null, 0, 0],
    [null, null, null],
    [null, undefined, undefined]
  ])(
    'uses score sources only (wellness %s, daily %s → %s)',
    async (sleepScore, dailyScore, expected) => {
      const handler = await getHandler()
      vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
        {
          date: new Date('2026-03-11T00:00:00Z'),
          sleepScore,
          sleepQuality: 10,
          sleepHours: null,
          sleepSecs: null
        }
      ] as any)
      vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue(
        dailyScore === undefined
          ? []
          : ([{ date: new Date('2026-03-11T00:00:00Z'), sleepScore: dailyScore }] as any)
      )

      const result = await handler({
        query: { startDate: '2026-03-05', endDate: '2026-03-11' }
      } as any)

      expect(result).toHaveLength(1)
      expect(result[0].sleepScore).toBe(expected)
      const serialized = JSON.parse(JSON.stringify(result))[0]
      if (expected === undefined) {
        expect(serialized).not.toHaveProperty('sleepScore')
      } else {
        expect(serialized.sleepScore).toBe(expected)
      }
    }
  )

  it('retains daily-only rows, date ordering and nullish field merges', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([
      {
        date: new Date('2026-03-11T00:00:00Z'),
        hrv: 40,
        restingHr: 60,
        hoursSlept: 8,
        sleepScore: 70,
        recoveryScore: 75
      },
      {
        date: new Date('2026-03-05T00:00:00Z'),
        hrv: 45,
        restingHr: 55,
        hoursSlept: 7,
        sleepScore: 80,
        recoveryScore: 85
      }
    ] as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      {
        date: new Date('2026-03-11T00:00:00Z'),
        hrv: 50,
        restingHr: null,
        sleepHours: 0,
        sleepSecs: 28800,
        sleepScore: null,
        sleepQuality: null,
        recoveryScore: 0,
        readiness: 90
      }
    ] as any)

    const result = await handler({
      query: { startDate: '2026-03-05', endDate: '2026-03-11' }
    } as any)

    expect(result).toEqual([
      {
        date: '2026-03-05',
        hrv: 45,
        restingHr: 55,
        hoursSlept: 7,
        sleepScore: 80,
        recoveryScore: 85
      },
      {
        date: '2026-03-11',
        hrv: 50,
        restingHr: 60,
        hoursSlept: 0,
        sleepScore: 70,
        recoveryScore: 0,
        readiness: 90
      }
    ])
  })

  it('names the scale of a small readiness, without its history', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      settings: { readinessScale: 'HRV4TRAINING' }
    } as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      {
        id: 'w-1',
        date: new Date('2026-03-10'),
        readiness: 9
      },
      {
        id: 'w-2',
        date: new Date('2026-03-11'),
        readiness: 8
      }
    ] as any)
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { id: 'w-1', history: [{ source: 'garmin', changes: 'created' }] },
      { id: 'w-2', history: [{ source: 'manual', changes: 'created' }] }
    ])

    const result = await handler({
      query: { startDate: '2026-03-05', endDate: '2026-03-11' }
    } as any)

    expect(result.map((day: any) => day.readinessOutOf)).toEqual([10, 100])
    expect(result[0]).not.toHaveProperty('history')
  })

  it('returns the fields the wellness indicators compare against', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([
      { date: new Date('2026-03-10T00:00:00Z'), spO2: 96 },
      { date: new Date('2026-03-11T00:00:00Z'), spO2: 95 }
    ] as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      {
        date: new Date('2026-03-10T00:00:00Z'),
        weight: 70,
        spO2: null,
        systolic: 120,
        stress: 3,
        mood: 4
      },
      {
        date: new Date('2026-03-11T00:00:00Z'),
        weight: 68,
        spO2: 98,
        systolic: 115,
        stress: 0,
        mood: 7
      }
    ] as any)

    const result = await handler({
      query: { startDate: '2026-03-05', endDate: '2026-03-11' }
    } as any)

    expect(result).toEqual([
      expect.objectContaining({ weight: 70, spO2: 96, systolic: 120, stress: 3, mood: 4 }),
      expect.objectContaining({ weight: 68, spO2: 98, systolic: 115, stress: 0, mood: 7 })
    ])
  })

  it.each([
    ['2026-03-11', '2026-03-05'],
    ['2016-01-01', '2026-03-11']
  ])('rejects a reversed or oversized range (%s to %s)', async (startDate, endDate) => {
    const handler = await getHandler()

    await expect(handler({ query: { startDate, endDate } } as any)).rejects.toMatchObject({
      statusCode: 400
    })
    expect(wellnessRepository.getForUser).not.toHaveBeenCalled()
  })

  it('returns the VO2max of each day', async () => {
    const handler = await getHandler()
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { date: new Date('2026-03-11T00:00:00Z'), vo2max: 52.5 }
    ] as any)

    const result = await handler({
      query: { startDate: '2026-03-04', endDate: '2026-03-11' }
    } as any)

    expect(result[0]).toMatchObject({ date: '2026-03-11', vo2max: 52.5 })
  })

  it('returns the readings that the Today card draws trends from', async () => {
    const readings = { fatigue: 8, bodyFat: 15.5, respiration: 14, skinTemp: 33.2 }
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { id: 'w1', date: new Date('2026-12-20T00:00:00Z'), ...readings }
    ] as any)
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([])

    const handler = (await import('../../../../../server/api/wellness/trend.get')).default
    const result = await (handler as any)({
      query: { startDate: '2026-12-20', endDate: '2026-12-20' }
    })

    expect(result[0]).toMatchObject(readings)
    expect(vi.mocked(wellnessRepository.getForUser).mock.lastCall![1]!.select).toMatchObject({
      fatigue: true,
      bodyFat: true,
      respiration: true,
      skinTemp: true
    })
  })
})
