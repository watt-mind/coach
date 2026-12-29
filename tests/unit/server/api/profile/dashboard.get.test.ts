import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { SLEEPLESS_NIGHT_WHERE } from '../../../../../server/utils/wellness-edits'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (error: any) => error)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    wellness: { findFirst: vi.fn(), findMany: vi.fn() },
    bodyMeasurementEntry: { findMany: vi.fn(), findFirst: vi.fn() },
    dailyMetric: { findFirst: vi.fn() },
    report: { count: vi.fn() },
    integration: { findMany: vi.fn(), findUnique: vi.fn() },
    oAuthConsent: { findMany: vi.fn() },
    workout: { findFirst: vi.fn() }
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn() }
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: vi.fn(), count: vi.fn() }
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { count: vi.fn() }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { count: vi.fn() }
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn() }
}))

vi.mock('../../../../../server/utils/date', () => ({
  calculateAge: vi.fn(() => null),
  formatDateUTC: (date: Date, format: string) => {
    if (format === 'yyyy-MM-dd') return date.toISOString().slice(0, 10)
    return date.toISOString()
  },
  getEndOfDayUTC: vi.fn(() => new Date('2026-07-21T23:59:59.999Z')),
  getUserLocalDate: vi.fn(() => new Date('2026-07-21T00:00:00.000Z')),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))

vi.mock('../../../../../server/utils/wellness', () => ({
  normalizeStressScore: (value: number | null) => value
}))

const getHandler = async () => {
  const module = await import('../../../../../server/api/profile/dashboard.get')
  return module.default
}

describe('GET /api/profile/dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    vi.mocked(requireAuth).mockResolvedValue({
      id: 'athlete-1',
      name: 'Test Athlete',
      country: 'US',
      dob: null,
      weight: 78.2,
      weightUnits: 'Kilograms',
      weightSourceMode: 'AUTO',
      height: null,
      heightUnits: 'Centimeters',
      distanceUnits: 'Miles',
      temperatureUnits: 'Fahrenheit',
      ftp: 200,
      restingHr: 60,
      maxHr: 190,
      lthr: 170,
      nutritionTrackingEnabled: true,
      uiLanguage: 'fr',
      language: 'en',
      profileLastUpdated: null
    } as any)
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([] as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({
      value: 78.2,
      profileWeight: 78.2,
      latestWellnessWeight: null,
      weightSourceMode: 'AUTO',
      source: { type: 'profile', source: 'profile', label: 'Profile', date: null }
    } as any)
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(wellnessRepository.count).mockResolvedValue(2)
    vi.mocked(workoutRepository.count).mockResolvedValue(0)
    vi.mocked(nutritionRepository.count).mockResolvedValue(0)
    vi.mocked(prisma.report.count).mockResolvedValue(0)
    vi.mocked(prisma.integration.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.oAuthConsent.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
  })

  it('looks past a retracted night in both sources', async () => {
    await (
      await getHandler()
    )({} as any)
    expect(vi.mocked(prisma.wellness.findFirst).mock.calls[1]![0]!.where).toMatchObject({
      OR: [
        { sleepHours: { gt: 0 } },
        { sleepSecs: { gt: 0 } },
        // Unless the athlete entered it (CW-1588)
        SLEEPLESS_NIGHT_WHERE
      ]
    })
    expect(vi.mocked(prisma.dailyMetric.findFirst).mock.calls[1]![0]!.where).toMatchObject({
      hoursSlept: { gt: 0 }
    })
  })

  it('counts a night without sleep that the athlete entered as wellness of its day', async () => {
    await (
      await getHandler()
    )({} as any)
    const { where } = vi.mocked(prisma.wellness.findFirst).mock.calls[0]![0] as any
    expect(where.OR).toContainEqual(SLEEPLESS_NIGHT_WHERE)
  })

  it('excludes hidden copies from the latest workout date', async () => {
    await (
      await getHandler()
    )({} as any)
    expect(prisma.workout.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isDuplicate: false }),
        select: { date: true }
      })
    )
  })

  it('fills only missing readings from daily metrics for the same day', async () => {
    const date = new Date('2026-07-21')
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue({
      date,
      hrv: 65,
      restingHr: null,
      recoveryScore: null
    } as any)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue({
      date,
      hrv: 40,
      restingHr: 49,
      recoveryScore: 74
    } as any)
    const { profile } = await (await getHandler())({} as any)
    expect(profile).toMatchObject({ recentHRV: 65, restingHr: 49, recentRecoveryScore: 74 })
  })

  it('keeps the interface locale separate from the coaching language', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)
    const result: any = await (await getHandler())({} as any)
    expect(result.profile.uiLanguage).toBe('fr')
    expect(result.profile).toMatchObject({ id: 'athlete-1', timezone: 'America/New_York' })
  })
  it('requests exactly seven inclusive calendar days for average HRV', async () => {
    const date = new Date('2026-07-21')
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue({ date, hrv: 60 } as any)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)
    await (
      await getHandler()
    )({} as any)
    expect(wellnessRepository.getForUser).toHaveBeenCalledWith(
      'athlete-1',
      expect.objectContaining({ startDate: new Date('2026-07-15'), endDate: date })
    )
  })
  it('returns the unit preferences the app formats distances and temperatures with', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)

    const handler = await getHandler()
    const result: any = await handler({} as any)

    expect(result.profile).toMatchObject({
      distanceUnits: 'Miles',
      temperatureUnits: 'Fahrenheit'
    })
    // A workout recorded by two apps counts once.
    expect(vi.mocked(workoutRepository.count).mock.calls[0]![1]?.includeDuplicates).toBeFalsy()
  })

  it('asks for an FTP only from an athlete who trains with power', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)
    vi.mocked(requireAuth).mockResolvedValue({ id: 'athlete-1', ftp: null } as any)
    const handler = await getHandler()
    const missing = 'Functional Threshold Power (FTP)'

    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([{ types: ['Run'] }] as any)
    const runner: any = await handler({} as any)
    expect(runner.usesPower).toBe(false)
    expect(runner.missingFields).not.toContain(missing)

    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([{ types: ['Ride'] }] as any)
    const cyclist: any = await handler({} as any)
    expect(cyclist.usesPower).toBe(true)
    expect(cyclist.missingFields).toContain(missing)
  })

  it('keeps the newest readiness while falling back to the latest sleep-bearing record', async () => {
    const currentWellness = {
      date: new Date('2026-07-21T00:00:00.000Z'),
      restingHr: null,
      hrv: null,
      weight: null,
      bodyFat: null,
      readiness: 9,
      sleepHours: null,
      sleepSecs: null,
      recoveryScore: 90,
      spO2: null,
      respiration: null,
      skinTemp: null,
      vo2max: null,
      sleepDeepSecs: null,
      sleepRemSecs: null,
      sleepLightSecs: null,
      sleepAwakeSecs: null,
      systolic: null,
      diastolic: null,
      fatigue: null,
      stress: null,
      mood: null,
      lastSource: 'intervals'
    }
    const previousSleep = {
      date: new Date('2026-07-20T00:00:00.000Z'),
      sleepHours: 8.4,
      sleepSecs: 30150,
      sleepDeepSecs: 5400,
      sleepRemSecs: 6000,
      sleepLightSecs: 18000,
      sleepAwakeSecs: 750
    }

    vi.mocked(prisma.wellness.findFirst)
      .mockResolvedValueOnce(currentWellness as any)
      .mockResolvedValueOnce(previousSleep as any)
      .mockResolvedValueOnce(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null)

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(result.profile).toEqual(
      expect.objectContaining({
        recentReadiness: 9,
        recentRecoveryScore: 90,
        latestWellnessDate: '2026-07-21T00:00:00.000Z',
        recentSleep: 8.4,
        recentSleepDate: '2026-07-20T00:00:00.000Z',
        recentSleepDeep: 5400,
        recentSleepRem: 6000,
        recentSleepLight: 18000,
        recentSleepAwake: 750
      })
    )
  })

  it('shows the recovery score of a daily metric, not its sleep score', async () => {
    const date = new Date('2026-07-21T00:00:00.000Z')
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue({
      date,
      sleepScore: 90,
      recoveryScore: 20
    } as any)
    const handler = await getHandler()

    expect(((await handler({} as any)) as any).profile.recentRecoveryScore).toBe(20)
    const queries = vi.mocked(prisma.dailyMetric.findFirst).mock.calls.map(([q]) => q as any)
    expect(queries.some((q) => q.select.recoveryScore)).toBe(true)
  })

  it('names the scale of a readiness that was entered as a percentage', async () => {
    const date = new Date('2026-07-21T00:00:00.000Z')
    const history = [{ source: 'manual_edit', changes: { readiness: { old: null, new: 8 } } }]
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue({ date, readiness: 8, history } as any)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)

    const handler = await getHandler()
    const result: any = await handler({} as any)

    expect(result.profile).toMatchObject({ recentReadiness: 8, recentReadinessOutOf: 100 })
    const query = vi.mocked(prisma.wellness.findFirst).mock.calls[0]![0] as any
    expect(query.select.history).toBe(true)
  })

  it("reads no wellness after the athlete's today (CW-1247)", async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)

    const handler = await getHandler()
    await handler({} as any)

    for (const [query] of vi.mocked(prisma.wellness.findFirst).mock.calls) {
      expect((query as any).where.date.lte).toEqual(new Date('2026-07-21T00:00:00.000Z'))
    }
  })

  it('shows a body fat reading that was moved to a day without one', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValueOnce({
      recordedAt: new Date('2026-07-21T00:00:00.000Z'),
      value: 18
    } as any)

    const result: any = await (await getHandler())({} as any)

    expect(result.profile.recentBodyFat).toBe(18)
  })

  it('takes no daily metric that only has a sleep score', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)

    await (
      await getHandler()
    )({} as any)

    const [query] = vi.mocked(prisma.dailyMetric.findFirst).mock.calls[0] as any
    expect(query.where.OR).not.toContainEqual({ sleepScore: { not: null } })
  })

  it('shows the body fat before one that was deleted in Measurements', async () => {
    const days = [
      { id: 'tuesday', date: new Date('2026-07-21'), bodyFat: 21 },
      { id: 'monday', date: new Date('2026-07-20'), bodyFat: 20 }
    ]
    vi.mocked(prisma.wellness.findFirst).mockImplementation((async ({ where, select }: any) => {
      if (!select?.id) return null
      return days.find((day) => !where.date.lt || day.date < where.date.lt) ?? null
    }) as any)
    vi.mocked(prisma.wellness.findMany).mockImplementation((async ({ where }: any) =>
      days.filter((day) => day.date < where.date.lt)) as any)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.bodyMeasurementEntry.findMany)
      .mockResolvedValueOnce([
        {
          id: 'm1',
          sourceRefId: 'tuesday',
          metricKey: 'body_fat_pct',
          value: 21,
          isDeleted: true,
          recordedAt: days[0]!.date
        }
      ] as any)
      .mockResolvedValue([])

    const result: any = await (await getHandler())({} as any)

    expect(result.profile.recentBodyFat).toBe(20)
  })

  it('does not read the days before one by one when many body fat readings were deleted', async () => {
    const days = Array.from({ length: 41 }, (_, i) => ({
      id: `day-${i}`,
      date: new Date(Date.UTC(2026, 6, 21 - i)),
      bodyFat: 20 + i / 10
    }))
    vi.mocked(prisma.wellness.findFirst).mockImplementation((async ({ where, select }: any) =>
      select?.id
        ? (days.find((day) => !where.date.lt || day.date < where.date.lt) ?? null)
        : null) as any)
    vi.mocked(prisma.wellness.findMany).mockImplementation((async ({ where }: any) =>
      days.filter((day) => day.date < where.date.lt)) as any)
    vi.mocked(prisma.dailyMetric.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockReset()
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockImplementation((async ({ where }: any) =>
      where.OR
        ? days.slice(0, 40).map((day) => ({
            id: `m-${day.id}`,
            sourceRefId: day.id,
            metricKey: 'body_fat_pct',
            value: day.bodyFat,
            isDeleted: true,
            recordedAt: day.date
          }))
        : []) as any)

    const result: any = await (await getHandler())({} as any)

    expect(result.profile.recentBodyFat).toBe(24)
    expect(vi.mocked(prisma.bodyMeasurementEntry.findMany).mock.calls.length).toBeLessThan(10)
  })
})
