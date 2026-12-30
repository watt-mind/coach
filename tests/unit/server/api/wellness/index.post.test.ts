import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { scheduleStressRecalculation } from '../../../../../server/utils/calculate-workout-stress'
import { requireAuth } from '../../../../../server/utils/auth-guard'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  scheduleStressRecalculation: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: vi.fn(), getForUser: vi.fn(), findFirst: vi.fn() }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    oAuthApp: { findUnique: vi.fn() },
    wellness: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    dailyMetric: { findMany: vi.fn() },
    llmUsage: { findFirst: vi.fn() },
    bodyMeasurementEntry: {
      findFirst: vi.fn(),
      findMany: vi.fn(async () => []),
      create: vi.fn(),
      update: vi.fn()
    }
  }
}))

const upload = async (body: any, context: any = {}) =>
  (await import('../../../../../server/api/wellness/index.post')).default({
    body: { date: '2026-03-04', ...body },
    context
  } as any)

const recorded = () =>
  vi
    .mocked(prisma.bodyMeasurementEntry.create)
    .mock.calls.map(([args]: any) => [args.data.metricKey, args.data.value, args.data.source])

describe('POST /api/wellness measurement attribution', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(wellnessRepository.upsert).mockResolvedValue({
      record: {
        id: 'wellness-1',
        date: new Date('2026-03-04'),
        weight: 70,
        bodyFat: 18,
        rawJson: { withings: { muscleMass: 54, boneMass: 3 } }
      }
    } as any)
  })

  it('has the later workouts recalculated when it brings fitness or fatigue', async () => {
    await upload({ hrv: 50 })
    expect(scheduleStressRecalculation).not.toHaveBeenCalled()
    vi.mocked(wellnessRepository.upsert).mockResolvedValueOnce({
      record: { id: 'wellness-1', date: new Date('2026-03-04'), ctl: 42, atl: 42 }
    } as any)
    await upload({ ctl: 42, atl: 42 })
    expect(scheduleStressRecalculation).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      new Date('2026-03-04')
    )
  })

  it.each([
    ['the same day again', 42, 42, 42, 0],
    ['a correction protected from an upload', 39, 39, 39, 0],
    ['a concurrent save already applied the correction', 39, 42, 42, 0],
    ['a concurrent save changed the old value', 42, 39, 42, 1]
  ] as const)(
    'checks the stored load on the successful write for %s',
    async (_case, first, before, after, jobs) => {
      const row = { id: 'wellness-1', date: new Date('2026-03-04'), atl: 37 }
      vi.mocked(wellnessRepository.upsert).mockImplementationOnce(
        async (_user, _day, _create, _update, _source, options) => {
          options?.assertCurrent?.({ ...row, ctl: first } as any)
          if (before !== first) options?.assertCurrent?.({ ...row, ctl: before } as any)
          return { record: { ...row, ctl: after } } as any
        }
      )

      await upload({ ctl: 42, hrv: 52 })
      expect(scheduleStressRecalculation).toHaveBeenCalledTimes(jobs)
    }
  )

  it('updates later workouts even if recording a body measurement fails after the day was saved', async () => {
    vi.mocked(wellnessRepository.upsert).mockResolvedValueOnce({
      record: { id: 'wellness-1', date: new Date('2026-03-04'), atl: 32, bodyFat: 17 }
    } as any)
    vi.mocked(prisma.bodyMeasurementEntry.create).mockRejectedValueOnce(
      new Error('measurement failed')
    )

    await expect(upload({ atl: 32, bodyFat: 17 })).rejects.toThrow('measurement failed')
    expect(scheduleStressRecalculation).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      new Date('2026-03-04')
    )
  })

  it.each([
    ['healthkit', 'America/Los_Angeles', '2026-03-10T00:00:00.000Z', '2026-03-10'],
    ['healthkit', 'America/Los_Angeles', '2026-03-10T00:00:00', '2026-03-10'],
    ['healthkit', 'America/Los_Angeles', '2026-03-10T01:00:00', '2026-03-10'],
    ['healthkit', 'America/Los_Angeles', '2026-03-10T00:00:01Z', '2026-03-09'],
    ['health_connect', 'America/Los_Angeles', '2026-03-10T00:00:00+02:00', '2026-03-09'],
    ['healthkit', 'Europe/Berlin', '2026-03-29T00:30:00+01:00', '2026-03-29'],
    ['health_connect', 'America/Los_Angeles', '2026-11-01T22:30:00-08:00', '2026-11-01'],
    ['healthkit', 'America/Los_Angeles', '2026-03-29', '2026-03-29'],
    ['health_connect', 'Asia/Tokyo', '2026-03-29T20:00:00-04:00', '2026-03-30']
  ])('uses the athlete day for %s in %s at %s', async (source, timezone, date, expected) => {
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1', timezone } as any)
    vi.mocked(prisma.oAuthApp.findUnique).mockResolvedValue({ isOfficial: true } as any)
    await upload(
      { date, hrv: 53, rawJson: { source } },
      { authType: 'oauth', oauthAppId: 'mobile' }
    )
    expect(vi.mocked(wellnessRepository.upsert).mock.calls[0]![1]).toEqual(new Date(expected))
  })

  it.each([
    ['manual', {}, {}],
    ['oauth:app-1', { authType: 'oauth', oauthAppId: 'app-1' }, {}],
    ['healthkit', { authType: 'oauth', oauthAppId: 'app-1' }, { rawJson: { source: 'healthkit' } }]
  ])('records nothing for a sleep-only %s upload', async (_source, context, extra) => {
    vi.mocked(prisma.oAuthApp.findUnique).mockResolvedValue({ isOfficial: true } as any)

    await upload({ sleepHours: 8, ...extra }, context)

    expect(prisma.bodyMeasurementEntry.findFirst).not.toHaveBeenCalled()
    expect(recorded()).toEqual([])
  })

  it('leaves an odd reading out of a device upload and keeps the rest', async () => {
    vi.mocked(prisma.oAuthApp.findUnique).mockResolvedValue({ isOfficial: true } as any)

    await upload(
      {
        weight: 610,
        sleepHours: 7,
        systolic: 80,
        diastolic: 120,
        rawJson: { source: 'healthkit' }
      },
      { authType: 'oauth', oauthAppId: 'app-1' }
    )

    const saved = vi.mocked(wellnessRepository.upsert).mock.calls[0]![2] as any
    expect(saved).toMatchObject({ sleepHours: 7 })
    for (const field of ['weight', 'systolic', 'diastolic']) expect(saved[field]).toBeUndefined()
    expect(recorded()).toEqual([])
  })

  it('rejects an odd value the athlete typed, unless it is stored already', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({ weight: 610 } as any)

    await expect(upload({ sleepHours: 78 }, { authType: 'session' })).rejects.toMatchObject({
      statusCode: 400
    })
    expect(wellnessRepository.upsert).not.toHaveBeenCalled()

    await upload({ weight: 610, sleepHours: 7 }, { authType: 'session' })
    expect(wellnessRepository.upsert).toHaveBeenCalled()
  })

  it('checks one blood pressure value against the stored other one', async () => {
    vi.mocked(prisma.wellness.findUnique).mockResolvedValue({
      systolic: 120,
      diastolic: 80
    } as any)

    await expect(upload({ systolic: 75 }, { authType: 'session' })).rejects.toMatchObject({
      statusCode: 400
    })
    expect(wellnessRepository.upsert).not.toHaveBeenCalled()

    await upload({ systolic: 75, hrv: 50 })
    const saved = vi.mocked(wellnessRepository.upsert).mock.calls[0]![2] as any
    expect(saved).toMatchObject({ hrv: 50 })
    expect(saved.systolic).toBeUndefined()
  })

  it('records only the supplied metrics, including zero', async () => {
    await upload({ weight: 71, bodyFat: 0 })

    expect(recorded()).toEqual([
      ['weight', 71, 'manual'],
      ['body_fat_pct', 0, 'manual']
    ])
  })

  it('records no weight that the athlete cleared in the wellness record', async () => {
    vi.mocked(wellnessRepository.upsert).mockResolvedValue({
      record: {
        id: 'wellness-1',
        date: new Date('2026-03-04'),
        weight: null,
        bodyFat: 18,
        history: [{ source: 'manual_edit', changes: { weight: { old: 71, new: null } } }]
      }
    } as any)

    await upload({ weight: 70, bodyFat: 18, rawJson: { source: 'healthkit' } })

    expect(recorded()).toEqual([['body_fat_pct', 18, 'manual']])
  })

  it('records no cleared body fat from the raw data of another source either', async () => {
    vi.mocked(wellnessRepository.upsert).mockResolvedValue({
      record: {
        id: 'wellness-1',
        date: new Date('2026-03-04'),
        weight: 70,
        bodyFat: null,
        history: [{ source: 'manual_edit', changes: { bodyFat: { old: 20, new: null } } }]
      }
    } as any)

    await upload({ bodyFat: 22.3, rawJson: { fatRatio: 22.3, muscleMass: 33 } })

    expect(recorded()).toEqual([['muscle_mass_kg', 33, 'manual']])
  })

  it.each([
    ['session', true],
    ['api_key', false]
  ])('counts a value sent with %s as the athlete’s: %s', async (authType, athleteEntry) => {
    const { bodyMeasurementService } =
      await import('../../../../../server/utils/services/bodyMeasurementService')
    const record = vi.spyOn(bodyMeasurementService, 'recordWellnessMetrics')

    await upload({ weight: 71 }, { authType })

    expect(record.mock.calls[0]![1].athleteEntry).toBe(athleteEntry)
    record.mockRestore()
  })

  it('records rawJson-only body composition from the request', async () => {
    await upload({ rawJson: { muscleMass: 33 } })

    expect(recorded()).toEqual([['muscle_mass_kg', 33, 'manual']])
  })
})

describe('POST /api/wellness weight validation', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
  })

  it.each([0, -70])('rejects weight %s', async (weight) => {
    await expect(upload({ weight })).rejects.toMatchObject({ statusCode: 400 })
    expect(wellnessRepository.upsert).not.toHaveBeenCalled()
  })
})

describe('POST /api/wellness sleep corrections (CW-835)', () => {
  let stored: any

  beforeEach(async () => {
    vi.resetAllMocks()
    stored = null
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.dailyMetric.findMany).mockResolvedValue([])
    vi.mocked(prisma.wellness.findUnique).mockImplementation((async () => stored) as any)
    vi.mocked(prisma.wellness.findMany).mockImplementation((async () => [stored]) as any)
    const save = async ({ data }: any) => {
      stored = { id: 'wellness-1', updatedAt: new Date(), ...stored, ...data }
      return stored
    }
    vi.mocked(prisma.wellness.create).mockImplementation(save as any)
    vi.mocked(prisma.wellness.update).mockImplementation(save as any)
    const actual = await vi.importActual<any>(
      '../../../../../server/utils/repositories/wellnessRepository'
    )
    vi.mocked(wellnessRepository.upsert).mockImplementation(actual.wellnessRepository.upsert)
    vi.mocked(wellnessRepository.getForUser).mockImplementation((async () => [stored]) as any)
    vi.mocked(wellnessRepository.findFirst).mockImplementation((async () => ({
      ...stored
    })) as any)
  })

  it.each([
    ['seconds after hours', { sleepHours: 8 }, { sleepSecs: 21600 }, 6, 21600],
    ['hours after seconds', { sleepSecs: 28800 }, { sleepHours: 6.5 }, 6.5, 23400],
    ['zero seconds', { sleepHours: 8 }, { sleepSecs: 0 }, 0, 0],
    ['zero hours', { sleepSecs: 28800 }, { sleepHours: 0 }, 0, 0],
    ['neither unit', { sleepHours: 8 }, { hrv: 50 }, 8, 28800],
    ['both units', { sleepHours: 8 }, { sleepHours: 7, sleepSecs: 21600 }, 7, 21600]
  ])('stores and shows %s', async (_name, first, second, hours, secs) => {
    await upload(first)
    await upload(second)

    expect(stored).toMatchObject({ sleepHours: hours, sleepSecs: secs, lastSource: 'manual' })

    vi.stubGlobal('getQuery', () => ({ startDate: '2026-03-01', endDate: '2026-03-05' }))
    const trend = (await import('../../../../../server/api/wellness/trend.get')).default
    await expect(trend({} as any)).resolves.toMatchObject([{ hoursSlept: hours }])

    vi.stubGlobal('getRouterParam', () => '2026-03-04')
    const detail = (await import('../../../../../server/api/wellness/[wellnessId].get')).default
    await expect(detail({} as any)).resolves.toMatchObject({ sleepHours: hours })
  })

  it('records both units in the history of a correction', async () => {
    await upload({ sleepHours: 8 })
    await upload({ sleepSecs: 21600 })

    expect(stored.history).toHaveLength(2)
    expect(stored.history[1].changes).toEqual({
      sleepHours: { old: 8, new: 6 },
      sleepSecs: { old: 28800, new: 21600 }
    })
  })
})
