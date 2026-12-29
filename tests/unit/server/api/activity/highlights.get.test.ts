import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'

const queryRef = vi.hoisted(() => ({ current: { days: '14' } as Record<string, any> }))

vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('h3', () => ({
  defineEventHandler: (fn: unknown) => fn,
  getQuery: () => queryRef.current,
  createError: (err: any) => err
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC')
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn(),
    count: vi.fn()
  }
}))

describe('GET /api/activity/highlights', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T12:00:00.000Z'))
    queryRef.current = { days: '14' }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['YTD', '2027-01-01T08:00Z', 1],
    ['YTD', '2027-03-15T07:30Z', 74],
    ['3650', '2027-01-01T08:30Z', 2]
  ])('counts local days in %s at %s', async (days, at, expected) => {
    queryRef.current = { days }
    vi.setSystemTime(new Date(at))
    const { getUserTimezone } = await import('../../../../../server/utils/date')
    vi.mocked(getUserTimezone).mockResolvedValueOnce('America/Los_Angeles')
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { date: new Date('2027-01-01T07:30Z') }
    ] as any)
    const handler = (await import('../../../../../server/api/activity/highlights.get')).default
    expect((await handler({} as any)).period.days).toBe(expected)
  })

  it('includes a date-only session before noon and stops at local midnight', async () => {
    vi.setSystemTime(new Date('2026-12-25T01:00Z'))
    const { getUserTimezone } = await import('../../../../../server/utils/date')
    vi.mocked(getUserTimezone).mockResolvedValueOnce('Asia/Kathmandu')
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
    const handler = (await import('../../../../../server/api/activity/highlights.get')).default
    await handler({} as any)
    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ endDate: new Date('2026-12-25T18:14:59.999Z') })
    )
  })
  it('fetches the union range once with lean select and computes period, acute, and chronic loads accurately', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      // 3 days ago: inside 7d acute, 14d period, 42d chronic
      {
        date: new Date('2026-12-22T10:00:00.000Z'),
        durationSec: 3600,
        distanceMeters: 30000,
        tss: 70
      },
      // 10 days ago: inside 14d period & 42d chronic, outside 7d acute
      {
        date: new Date('2026-12-15T10:00:00.000Z'),
        durationSec: 5400,
        distanceMeters: 45000,
        tss: 100
      },
      // A fourth recorded week, outside the period and without load
      { date: new Date('2026-12-02T10:00:00.000Z'), durationSec: 600, tss: 0 },
      // 30 days ago: inside 42d chronic only
      {
        date: new Date('2026-11-25T10:00:00.000Z'),
        durationSec: 7200,
        distanceMeters: 60000,
        tss: 140
      }
    ] as any)
    vi.mocked(workoutRepository.count).mockResolvedValue(2)

    const handler = (await import('../../../../../server/api/activity/highlights.get'))
      .default as any
    const result = await handler({})

    expect(workoutRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        includeDuplicates: false,
        select: expect.objectContaining({
          date: true,
          durationSec: true,
          distanceMeters: true,
          tss: true
        })
      })
    )
    expect(result.period).toEqual({
      days: 14,
      totalDuration: 9000,
      totalDistance: 75000,
      totalTSS: 170,
      workoutCount: 2,
      avgTSS: 85
    })
    expect(result.load.acuteLoad).toBeCloseTo(70 / 7, 5)
    expect(result.load.chronicLoad).toBeCloseTo(310 / 42, 5)
    expect(result.load.hasEnoughHistory).toBe(true)
  })

  it('needs four recorded weeks, not one old workout, for the load ratio', async () => {
    const on = (date: string) => ({ date: new Date(date), durationSec: 3600, tss: 60 })
    const { default: handler } = await import('../../../../../server/api/activity/highlights.get')
    const load = async (dates: string[]) => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce(dates.map(on) as any)
      return ((await handler({} as any)) as any).load
    }
    vi.mocked(workoutRepository.count).mockResolvedValue(1)

    expect(await load(['2026-12-25T10:00Z'])).toMatchObject({ hasEnoughHistory: false })
    expect(
      await load(['2026-12-25T10:00Z', '2026-12-15T10:00Z', '2026-12-08T10:00Z'])
    ).toMatchObject({ hasEnoughHistory: false })
    expect(
      await load([
        '2026-12-25T10:00Z',
        '2026-12-15T10:00Z',
        '2026-12-08T10:00Z',
        '2026-12-01T10:00Z'
      ])
    ).toMatchObject({ hasEnoughHistory: true })
  })

  it('counts weeks by local days across a clock change', async () => {
    vi.setSystemTime(new Date('2026-11-05T22:45:00Z'))
    const { getUserTimezone } = await import('../../../../../server/utils/date')
    vi.mocked(getUserTimezone).mockResolvedValueOnce('Europe/Budapest')
    // Two of them are in the last seven days, the late one 42 days and some minutes after the start
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce(
      ['2026-11-05T22:30Z', '2026-11-04T10:00Z', '2026-10-27T10:00Z', '2026-10-20T10:00Z'].map(
        (date) => ({ date: new Date(date), durationSec: 3600, tss: 60 })
      ) as any
    )
    const { default: handler } = await import('../../../../../server/api/activity/highlights.get')
    expect(((await handler({} as any)) as any).load.hasEnoughHistory).toBe(false)
  })

  it("counts today's workout entered without a time also before noon", async () => {
    vi.setSystemTime(new Date('2026-12-25T08:00:00.000Z'))
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
    vi.mocked(workoutRepository.count).mockResolvedValue(0)

    const { default: handler } = await import('../../../../../server/api/activity/highlights.get')
    await handler({} as any)

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.endDate).toEqual(
      new Date('2026-12-25T23:59:59.999Z')
    )
  })

  it('leaves a load from TRIMP alone out of the TSS totals, not out of the load', async () => {
    const date = new Date('2026-12-24T10:00:00.000Z')
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { date, durationSec: 3600, tss: 50 },
      { date, durationSec: 3600, trimp: 80 }
    ] as any)
    vi.mocked(workoutRepository.count).mockResolvedValue(1)

    const { default: handler } = await import('../../../../../server/api/activity/highlights.get')
    const result = (await handler({} as any)) as any

    expect(result.period).toMatchObject({ workoutCount: 2, totalTSS: 50, avgTSS: 50 })
    expect(result.load.acuteLoad).toBeCloseTo(130 / 7, 5)
  })

  it('compares 7 calendar days with 42, today included', async () => {
    const on = (date: string, tss: number) => ({
      date: new Date(date),
      durationSec: 3600,
      distanceMeters: 0,
      tss
    })
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      on('2026-12-24T10:00:00.000Z', 100),
      // Seven days back, later in the day than now: the eighth calendar day
      on('2026-12-18T18:00:00.000Z', 100),
      // 42 days back: the 43rd calendar day
      on('2026-11-13T18:00:00.000Z', 500)
    ] as any)
    vi.mocked(workoutRepository.count).mockResolvedValue(2)

    const handler = (await import('../../../../../server/api/activity/highlights.get'))
      .default as any
    const result = await handler({})

    expect(result.load.acuteLoad).toBeCloseTo(100 / 7, 5)
    expect(result.load.chronicLoad).toBeCloseTo(200 / 42, 5)
  })
})

describe('GET /api/activity/highlights all time (CW-1431)', () => {
  it('totals every activity, however old', async () => {
    vi.clearAllMocks()
    queryRef.current = { days: '3650' }
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { date: new Date('2010-01-01T10:00:00.000Z'), durationSec: 3600, tss: 50 },
      { date: new Date(), durationSec: 3600, tss: 30 }
    ] as any)
    vi.mocked(workoutRepository.count).mockResolvedValue(1)
    const { default: handler } = await import('../../../../../server/api/activity/highlights.get')

    const result = (await handler({} as any)) as any

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.startDate).toBeUndefined()
    expect(result.period.totalTSS).toBe(80)
    expect(result.period.days).toBeGreaterThan(3650)
  })

  it('averages TSS over the workouts whose load is known', async () => {
    const workout = (tss?: number) => ({ date: new Date('2026-12-22T10:00:00.000Z'), tss })
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      workout(60),
      workout(90),
      workout()
    ] as any)
    vi.mocked(workoutRepository.count).mockResolvedValue(0)

    const handler = (await import('../../../../../server/api/activity/highlights.get')).default
    const result = (await handler({} as any)) as any

    expect(result.period.avgTSS).toBe(75)
    expect(result.period.workoutCount).toBe(3)
  })
})
