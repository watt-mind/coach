import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  getCurrentFitnessSummary,
  getFormStatus
} from '../../../../../server/utils/training-stress'
import {
  getUserTimezone,
  getUserLocalDate,
  getStartOfYearUTC
} from '../../../../../server/utils/date'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query || {})
vi.stubGlobal('getHeader', (event: any, name: string) => event.headers?.[name])
vi.stubGlobal('getCookie', (event: any, name: string) => event.cookies?.[name])
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  // @ts-expect-error test-only statusCode assignment
  error.statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(),
  getUserLocalDate: vi.fn(),
  getStartOfYearUTC: vi.fn()
}))

vi.mock('../../../../../server/utils/training-stress', () => ({
  addDays: (date: Date, days: number) => {
    const d = new Date(date)
    d.setUTCDate(d.getUTCDate() + days)
    return d
  },
  FIRST_DAY_LOAD_RATIO: 5.5,
  LOAD_HISTORY_DAYS: 180,
  loadRowsForRange: vi.fn(),
  calculatePMCForDateRange: vi.fn(),
  getInitialPMCValues: vi.fn(),
  getCurrentFitnessSummary: vi.fn(),
  getFormStatus: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    $queryRaw: vi.fn(async () => [])
  }
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/performance/pmc.get')
  return mod.default
}

describe('GET /api/performance/pmc', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserTimezone).mockResolvedValue('Europe/Budapest')
    vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-03-09T00:00:00Z'))
    vi.mocked(getStartOfYearUTC).mockReturnValue(new Date('2026-01-01T00:00:00Z'))
    vi.mocked(getFormStatus).mockReturnValue({
      status: 'Productive',
      color: 'blue',
      description: 'Optimal training zone; building fitness'
    })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      dashboardSettings: { trainingLoad: { displayMode: 'adjusted' } }
    } as any)
  })

  it('uses pre-workout current fitness for the summary', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')

    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({
      ctl: 58.9,
      atl: 72.9,
      tsb: -14,
      formStatus: getFormStatus(-14),
      lastUpdated: new Date('2026-03-08T01:00:00Z')
    } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 40, atl: 45 } as any)
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([
      {
        date: new Date('2026-03-08T00:00:00Z'),
        ctl: 58.9,
        atl: 72.9,
        tsb: -14,
        tss: 90
      }
    ] as any)

    const result = await handler({ query: { days: '7' } } as any)

    expect(getCurrentFitnessSummary).toHaveBeenCalledWith('user-1', undefined, {
      adjustForTodayUncompletedPlannedTSS: true,
      timezone: 'Europe/Budapest',
      exactProviderLoads: false
    })
    expect(result.summary.currentCTL).toBe(58.9)
    expect(result.summary.currentATL).toBe(72.9)
    expect(result.summary.currentTSB).toBe(-14)
  })

  it('asks for the exact values of the provider in Intervals mode', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([])

    await handler({ query: { displayMode: 'intervals' } } as any)

    for (const read of [getCurrentFitnessSummary, getInitialPMCValues, calculatePMCForDateRange]) {
      expect(vi.mocked(read).mock.lastCall!.at(-1)).toMatchObject({ exactProviderLoads: true })
    }
  })

  const lastPointFor = async (summary: Record<string, unknown>) => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {}, ...summary } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 40, atl: 45 } as any)
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([
      { date: new Date('2026-03-09T00:00:00Z'), ctl: 57, atl: 62, tsb: -5, tss: 0 }
    ] as any)

    const result = await handler({ query: { days: '7' } } as any)
    return result.data.at(-1)
  }

  it("ends the chart on today's summary", async () => {
    const summary = { ctl: 58, atl: 72, tsb: -14, day: new Date('2026-03-09T00:00:00Z') }
    expect(await lastPointFor(summary)).toMatchObject({ ctl: 58, atl: 72, tsb: -14 })
  })

  it.each([
    ['nothing is stored', { ctl: 0, atl: 0, tsb: 0, lastUpdated: null, day: null }],
    [
      'the last record is four days old',
      { ctl: 70, atl: 90, tsb: -20, day: new Date('2026-03-05T00:00:00Z') }
    ]
  ])('keeps the calculated last point when %s', async (_case, summary) => {
    expect(await lastPointFor(summary)).toMatchObject({ ctl: 57, atl: 62, tsb: -5 })
  })

  it.each([
    ['the day before the period', [['2026-03-02', 30, 35]], 30, 35],
    ['the loads before the data, when the period starts them', [], 40, 45]
  ])('measures the change from %s', async (_, earlier, startCTL, startATL) => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    // The handler moves the date it gets, so every call needs its own
    vi.mocked(getUserLocalDate).mockImplementation(() => new Date('2026-03-09T00:00:00Z'))
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 40, atl: 45 })
    vi.mocked(calculatePMCForDateRange).mockResolvedValue(
      [...(earlier as [string, number, number][]), ['2026-03-03', 50, 60] as const].map(
        ([day, ctl, atl]) => ({ date: new Date(day), ctl, atl, tsb: ctl - atl, tss: 0 })
      ) as any
    )

    const { summary } = await handler({ query: { days: '7' } } as any)

    expect(summary).toMatchObject({ startCTL, startATL })
  })

  it.each([
    ['its first loads, when the provider knows earlier training', 60, 70, 60, 70],
    ['zero, when the athlete starts training that day', 2, 12, 0, 0]
  ])(
    'measures the change of a history without earlier loads from %s',
    async (_, ctl, atl, startCTL, startATL) => {
      const handler = await getHandler()
      const { calculatePMCForDateRange, getInitialPMCValues } =
        await import('../../../../../server/utils/training-stress')
      vi.mocked(getUserLocalDate).mockImplementation(() => new Date('2026-03-09T00:00:00Z'))
      vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
      vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
      vi.mocked(calculatePMCForDateRange).mockResolvedValue([
        { date: new Date('2026-03-03'), ctl, atl, tsb: ctl - atl, tss: 80 },
        { date: new Date('2026-03-04'), ctl: 61, atl: 72, tsb: -11, tss: 80 }
      ] as any)

      const { summary } = await handler({ query: { days: '7' } } as any)

      expect(summary).toMatchObject({ startCTL, startATL })
    }
  )

  it('ends the chart with the values of the summary', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    const point = (day: string, ctl: number, atl: number) => ({
      date: new Date(day),
      ctl,
      atl,
      tsb: ctl - atl,
      tss: 0
    })
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({
      ctl: 41,
      atl: 60,
      tsb: -19,
      formStatus: {},
      day: new Date('2026-03-09')
    } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    // Today's stored loads include a planned workout.
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([
      point('2026-03-08', 42, 70),
      point('2026-03-09', 45, 90)
    ])

    const { data } = await handler({ query: { days: '7' } } as any)

    expect(data).toMatchObject([
      { ctl: 42, atl: 70, tsb: -28 },
      { ctl: 41, atl: 60, tsb: -19 }
    ])
  })

  const requestedStartDate = async (query: Record<string, unknown>) => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserLocalDate).mockImplementation(() => new Date('2026-03-09T00:00:00Z'))
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 } as any)
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([])

    await handler({ query } as any)

    return vi.mocked(calculatePMCForDateRange).mock.calls[0]![0].toISOString().slice(0, 10)
  }

  const daysBefore = (days: number) =>
    new Date(Date.UTC(2026, 2, 9 - days)).toISOString().slice(0, 10)

  it.each([
    // Today is one of the days, so a period starts one day less before it
    [{ days: '2000000' }, daysBefore(3649)],
    [{ days: '3650' }, daysBefore(3649)],
    [{}, daysBefore(89)],
    [{ days: 'YTD' }, '2026-01-01']
  ])('resolves %j to start date %s', async (query, expected) => {
    expect(await requestedStartDate(query)).toBe(expected)
  })

  it('starts all time at the first record of a longer history (CW-1458)', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
      { date: new Date('2014-05-04T00:00:00Z'), isWorkout: true }
    ])
    const { getUserLocalDate } = await import('../../../../../server/utils/date')
    const { calculatePMCForDateRange, getCurrentFitnessSummary, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserLocalDate).mockImplementation(
      (_timezone, date) => new Date(date ?? '2026-03-09T00:00:00Z')
    )
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 } as any)
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([])

    await (
      await getHandler()
    )({ query: { days: '3650' } } as any)

    expect(vi.mocked(calculatePMCForDateRange).mock.calls[0]![0]).toEqual(
      new Date('2014-05-04T00:00:00Z')
    )
  })

  it.each(['0', '-5', '1.5', '30abc', 'abc', '', [['7', '30']]])(
    'rejects days=%j before any repository call',
    async (days) => {
      const handler = await getHandler()

      await expect(handler({ query: { days } } as any)).rejects.toMatchObject({ statusCode: 400 })
      expect(getUserTimezone).not.toHaveBeenCalled()
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
      expect(getCurrentFitnessSummary).not.toHaveBeenCalled()
    }
  )

  it('starts the year to date on January 1 of the athlete calendar', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([])
    // Midnight of January 1 in Tokyo, as an instant
    vi.mocked(getStartOfYearUTC).mockReturnValue(new Date('2025-12-31T15:00:00Z'))

    await handler({ query: { days: 'YTD' } } as any)

    expect(vi.mocked(calculatePMCForDateRange).mock.calls[0]![0]).toEqual(
      new Date('2026-01-01T00:00:00Z')
    )
  })

  it('counts the last seven days for the weekly TSS when the year has just started', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserLocalDate).mockImplementation(() => new Date('2027-01-01T00:00:00Z'))
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    const point = (day: string, tss: number) => ({ date: new Date(day), ctl: 0, atl: 0, tss })
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([
      point('2026-12-31', 100),
      point('2027-01-01', 20)
    ] as any)

    const { data, summary } = await handler({ query: { days: 'YTD' } } as any)

    expect(vi.mocked(calculatePMCForDateRange).mock.calls[0]![0]).toEqual(
      new Date('2026-12-26T00:00:00Z')
    )
    expect(summary.weeklyTSS).toBe(120)
    expect(data).toHaveLength(1)
    expect(summary.avgTSS).toBe(0)
  })

  it('averages the TSS over the workouts that have one', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    const date = new Date('2026-03-09T00:00:00Z')
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([
      { date, ctl: 5, atl: 9, tsb: -4, tss: 80, workoutCount: 2, unmeasuredWorkoutCount: 1 }
    ])

    const { data, summary } = await handler({ query: { days: '7' } } as any)

    expect(summary).toMatchObject({ avgTSS: 80 })
    expect(data[0]).toMatchObject({ workoutCount: 1 })
  })

  it('leaves workouts with TRIMP alone out of the values called TSS', async () => {
    const handler = await getHandler()
    const { calculatePMCForDateRange, getInitialPMCValues } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    const date = new Date('2026-03-09T00:00:00Z')
    const day = { date, ctl: 5, atl: 9, tsb: -4, tss: 140, workoutCount: 2 }
    vi.mocked(calculatePMCForDateRange).mockResolvedValue([
      { ...day, trimpLoad: 60, trimpWorkoutCount: 1 }
    ])

    const { data, summary } = await handler({ query: { days: '7' } } as any)

    expect(summary).toMatchObject({ weeklyTSS: 80, avgTSS: 80 })
    expect(data[0]).toMatchObject({ ctl: 5, tss: 80, workoutCount: 1 })
  })
})

describe('the weekly average of the chart period', () => {
  const day = (offset: number, tss: number) => ({
    date: new Date(Date.UTC(2026, 2, 9 - offset)),
    ctl: 0,
    atl: 0,
    tsb: 0,
    tss,
    workoutCount: tss ? 1 : 0
  })

  it.each([
    ['only the last week was recorded', [{ date: new Date('2026-03-05T00:00:00Z') }], 210],
    ['the history is older than the period', [{ date: new Date('2025-01-01T00:00:00Z') }], 21]
  ])('counts its days where %s', async (_case, firstRecord, expected) => {
    const training = await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserLocalDate).mockImplementation(() => new Date('2026-03-09T00:00:00Z'))
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(firstRecord as any)
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ formStatus: {} } as any)
    vi.mocked(training.getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
    // 70 days, of which the last five have a load
    vi.mocked(training.calculatePMCForDateRange).mockResolvedValue(
      Array.from({ length: 70 }, (_, index) => day(69 - index, index >= 65 ? 42 : 0))
    )

    const handler = await getHandler()
    const response: any = await handler({ query: { days: '70' } } as any)

    expect(response.summary.avgWeeklyTSS).toBeCloseTo(expected)
  })
})
