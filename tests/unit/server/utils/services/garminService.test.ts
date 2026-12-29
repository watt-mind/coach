import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '../../../../../shared/garmin'
import {
  extractGarminActivityCadence,
  extractGarminBodyBatteryScore,
  extractGarminReadinessScore,
  extractGarminSpO2Percentage,
  GarminService,
  isGarminExternalUserIdConflict
} from '../../../../../server/utils/services/garminService'

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    integration: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async () => null),
    getDefault: vi.fn(async () => null)
  }
}))

// CW-95: keep every real SDK export, but make `task()` hand back the raw run function so the
// garmin-backfill task's status handling can be exercised directly.
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    task: (config: any) => ({ id: config.id, run: config.run }),
    logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }
  }
})

const { calculateWorkoutStress } = vi.hoisted(() => ({ calculateWorkoutStress: vi.fn() }))
vi.mock('../../../../../server/utils/calculate-workout-stress', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  calculateWorkoutStress
}))

const garminRow = (overrides = {}) => ({
  id: 'int-1',
  userId: 'user-1',
  provider: 'garmin',
  externalUserId: 'garmin-1',
  accessToken: 'token-1',
  refreshToken: 'refresh-1',
  expiresAt: new Date(Date.now() + 86_400_000),
  scope: 'PARTNER_WRITE ACTIVITY_EXPORT HEALTH_EXPORT',
  ...overrides
})
const garminAnswers = (status: number, body: unknown = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))

// Runs after a failed test too, so its spies never reach the next one.
afterEach(() => vi.restoreAllMocks())

describe('Garmin admin events are confirmed with Garmin (CW-13)', () => {
  const { integration } = prismaMock
  const deregister = { deregistrations: [{ userId: 'garmin-1' }] }
  const permissions = { userPermissionsChange: [{ userId: 'garmin-1', permissions: ['FORGED'] }] }
  const process = (payload: any) => GarminService.processWebhookEvent(payload)

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('GARMIN_CLIENT_ID', 'id')
    vi.stubEnv('GARMIN_CLIENT_SECRET', 'secret')
    integration.findMany.mockReset().mockResolvedValue([garminRow()])
    integration.findUnique.mockReset().mockResolvedValue(garminRow())
    integration.deleteMany.mockReset().mockResolvedValue({ count: 1 })
    integration.updateMany.mockReset().mockResolvedValue({ count: 1 })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('ignores a deregistration while Garmin accepts the token', async () => {
    vi.stubGlobal('fetch', garminAnswers(200, []))
    await expect(process(deregister)).resolves.toMatchObject({
      handled: false,
      message: expect.stringContaining('1 deregistrations ignored')
    })
    expect(integration.deleteMany).not.toHaveBeenCalled()
  })

  it.each([401, 403])('deletes the connection when Garmin answers %s', async (status) => {
    vi.stubGlobal('fetch', garminAnswers(status, { message: 'revoked' }))
    await expect(process(deregister)).resolves.toMatchObject({ handled: true })
    expect(integration.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'int-1', accessToken: 'token-1' }
    })
  })

  describe('with an expired token', () => {
    beforeEach(() => {
      const expired = garminRow({ expiresAt: new Date(0) })
      integration.findUnique.mockResolvedValue(expired)
      prismaMock.$transaction.mockImplementation(async (run: any) =>
        run({ $queryRaw: vi.fn(), integration })
      )
    })

    it.each([400, 401])('deletes when the refresh is rejected with %s', async (status) => {
      vi.stubGlobal('fetch', garminAnswers(status, { error: 'invalid_grant' }))
      await expect(process(deregister)).resolves.toMatchObject({ handled: true })
      expect(integration.deleteMany).toHaveBeenCalledTimes(1)
    })

    it.each([
      [503, {}],
      [401, { error: 'invalid_client' }]
    ])('keeps the connection when the refresh fails with %s %o', async (status, body) => {
      vi.stubGlobal('fetch', garminAnswers(status, body))
      await expect(process(deregister)).rejects.toThrow('not confirmed')
      expect(integration.deleteMany).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['429', garminAnswers(429), '429'],
    ['500', garminAnswers(500), '500'],
    ['timeout', vi.fn(async () => Promise.reject(new Error('timed out'))), 'timed out']
  ])('keeps the connection on %s and reports the reason', async (_name, fetchMock, reason) => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', fetchMock)
    for (const payload of [deregister, permissions]) {
      const result = expect(process(payload)).rejects.toThrow(reason)
      await vi.runAllTimersAsync()
      await result
    }
    expect(integration.deleteMany).not.toHaveBeenCalled()
    expect(integration.updateMany).not.toHaveBeenCalled()
  })

  it('hands over only the events it could not confirm, without the summaries', async () => {
    vi.useFakeTimers()
    const rows = [
      garminRow(),
      garminRow({ id: 'int-2', externalUserId: 'garmin-2', accessToken: 'token-2' })
    ]
    integration.findMany.mockResolvedValue(rows)
    integration.findUnique.mockImplementation(async ({ where }: any) =>
      rows.find((row) => row.id === where.id)
    )
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, options: any) =>
        options.headers.Authorization === 'Bearer token-1'
          ? new Response('[]', { status: 200 })
          : new Response('{}', { status: 503 })
      )
    )
    const retryAdminEvents = vi.fn()
    const payload = { deregistrations: [{ userId: 'garmin-1' }, { userId: 'garmin-2' }] }

    const result = expect(
      GarminService.processWebhookEvent(payload, { retryAdminEvents })
    ).rejects.toThrow('not confirmed')
    await vi.runAllTimersAsync()
    await result

    expect(retryAdminEvents).toHaveBeenCalledExactlyOnceWith({
      deregistrations: [{ userId: 'garmin-2' }],
      userPermissionsChange: []
    })
  })

  it.each([
    ['valid', new Date(Date.now() + 86_400_000)],
    ['expired', new Date(0)]
  ])(
    'deletes a rejected connection with a %s token and no refresh token',
    async (_name, expiresAt) => {
      const row = garminRow({ refreshToken: null, expiresAt })
      integration.findMany.mockResolvedValue([row])
      integration.findUnique.mockResolvedValue(row)
      vi.stubGlobal('fetch', garminAnswers(401, { message: 'Unauthorized' }))

      await expect(process(deregister)).resolves.toMatchObject({ handled: true })
      expect(integration.deleteMany).toHaveBeenCalledTimes(1)
    }
  )

  it('checks again when the athlete reconnected during the check', async () => {
    integration.deleteMany.mockResolvedValue({ count: 0 })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, options: any) => {
        const isOld = options.headers.Authorization === 'Bearer token-1'
        integration.findUnique.mockResolvedValue(garminRow({ accessToken: 'token-2' }))
        return new Response(isOld ? '{"message":"revoked"}' : '[]', { status: isOld ? 401 : 200 })
      })
    )
    await expect(process(deregister)).resolves.toMatchObject({ handled: false })
  })

  it('stores what Garmin reports for a permission event and keeps OAuth scopes', async () => {
    vi.stubGlobal('fetch', garminAnswers(200, ['HEALTH_EXPORT']))
    await expect(process(permissions)).resolves.toMatchObject({ handled: true })
    expect(integration.updateMany.mock.calls[0]![0]).toEqual({
      where: { id: 'int-1' },
      data: { scope: 'PARTNER_WRITE HEALTH_EXPORT' }
    })
  })

  it('stores the summaries of a payload whose admin event is not confirmed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wellness = vi.spyOn(GarminService, 'processWellness').mockResolvedValue(undefined as any)
    vi.stubGlobal('fetch', garminAnswers(500))
    await expect(process({ ...deregister, dailies: [{ userId: 'garmin-1' }] })).rejects.toThrow(
      'not confirmed'
    )
    expect(wellness).toHaveBeenCalledTimes(1)
  })
})

describe('A Garmin delivery with records of several athletes (CW-1222)', () => {
  const { integration } = prismaMock
  const hrv = (userId: unknown, value: number) => ({ userId, lastNightAvg: value })
  const stored = () => processHRV.mock.calls.map(([userId, [record]]: any) => [userId, record])
  let processHRV: any

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    processHRV = vi.spyOn(GarminService, 'processHRV').mockResolvedValue(undefined as any)
    integration.findMany
      .mockReset()
      .mockImplementation(async ({ where }: any) =>
        ['garmin-1', 'garmin-2']
          .filter((id) => id === where.externalUserId)
          .map((externalUserId) =>
            garminRow({ externalUserId, userId: externalUserId.replace('garmin', 'user') })
          )
      )
  })
  afterEach(() => vi.restoreAllMocks())

  it('stores every record for the athlete it belongs to', async () => {
    const [one, two] = [hrv('garmin-1', 45), hrv('garmin-2', 83)]
    await expect(GarminService.processWebhookEvent({ hrv: [one, two] })).resolves.toMatchObject({
      handled: true
    })
    expect(stored()).toEqual([
      ['user-1', one],
      ['user-2', two]
    ])
  })

  it('applies the settings of each athlete', async () => {
    const lookup = integration.findMany.getMockImplementation()!
    integration.findMany.mockImplementation(async (args: any) =>
      (await lookup(args)).map((row: any) =>
        row.userId === 'user-1' ? { ...row, settings: { ingestWellness: false } } : row
      )
    )
    const two = hrv('garmin-2', 83)
    await GarminService.processWebhookEvent({ hrv: [hrv('garmin-1', 45), two] })
    expect(stored()).toEqual([['user-2', two]])
  })

  it('ignores records without a user or without a known connection', async () => {
    const known = hrv('garmin-2', 83)
    const records = [hrv(undefined, 1), hrv({ not: '' }, 2), hrv('unknown', 3), known]
    await expect(GarminService.processWebhookEvent({ hrv: records })).resolves.toMatchObject({
      handled: true
    })
    expect(stored()).toEqual([['user-2', known]])
    await expect(
      GarminService.processWebhookEvent({ hrv: records.slice(0, 3) })
    ).resolves.toMatchObject({ handled: false })
  })

  it('stores the records of the others before it reports a failure', async () => {
    processHRV.mockRejectedValueOnce(new Error('database down'))
    const two = hrv('garmin-2', 83)
    await expect(
      GarminService.processWebhookEvent({ hrv: [hrv('garmin-1', 45), two] })
    ).rejects.toThrow('database down')
    expect(stored()).toContainEqual(['user-2', two])
  })
})

describe('GarminService.extractPullToken', () => {
  it('prefers the webhook query token', () => {
    const token = GarminService.extractPullToken(
      { token: 'payload-token' },
      { query: { token: 'query-token' }, headers: { 'x-garmin-pull-token': 'header-token' } }
    )

    expect(token).toBe('query-token')
  })

  it('falls back to the payload token', () => {
    const token = GarminService.extractPullToken(
      { token: 'payload-token' },
      { query: {}, headers: {} }
    )

    expect(token).toBe('payload-token')
  })

  it('falls back to the header token and handles missing values', () => {
    expect(
      GarminService.extractPullToken({}, { query: {}, headers: { 'x-garmin-pull-token': 'abc' } })
    ).toBe('abc')

    expect(GarminService.extractPullToken({}, { query: {}, headers: {} })).toBeNull()
  })
})

describe('extractGarminPushList', () => {
  it('prefers Health API Push keys over legacy aliases', async () => {
    const { extractGarminPushList } =
      await import('../../../../../server/utils/services/garminService')

    expect(
      extractGarminPushList(
        {
          bodyComps: [{ userId: 'a', weightInGrams: 70000 }],
          bodyComposition: [{ userId: 'b' }]
        },
        'bodyComps',
        'bodyComposition'
      )
    ).toEqual([{ userId: 'a', weightInGrams: 70000 }])

    expect(
      extractGarminPushList(
        { bodyComposition: [{ userId: 'legacy' }] },
        'bodyComps',
        'bodyComposition'
      )
    ).toEqual([{ userId: 'legacy' }])

    expect(
      extractGarminPushList({ stressDetails: [{ userId: 's' }] }, 'stressDetails', 'stress')
    ).toEqual([{ userId: 's' }])

    expect(
      extractGarminPushList(
        { allDayRespiration: [{ userId: 'r' }] },
        'allDayRespiration',
        'respiration'
      )
    ).toEqual([{ userId: 'r' }])

    expect(extractGarminPushList({ pulseox: [{ userId: 'p' }] }, 'pulseox', 'pulseOx')).toEqual([
      { userId: 'p' }
    ])

    expect(extractGarminPushList({}, 'bodyComps', 'bodyComposition')).toEqual([])
  })
})

describe('GarminService.getActivityFileExternalIds', () => {
  it('matches activity file records back to garmin workout external ids', () => {
    expect(
      GarminService.getActivityFileExternalIds({
        activityId: 22047215050,
        summaryId: '22047215050-file'
      })
    ).toEqual(['22047215050', '22047215050-file'])
  })

  it('handles sparse records', () => {
    expect(GarminService.getActivityFileExternalIds({ summaryId: 'abc-file' })).toEqual([
      'abc-file',
      'abc'
    ])
    expect(GarminService.getActivityFileExternalIds({})).toEqual([])
  })

  it('picks primaryExternalId matching processActivities precedence (stripped summaryId before activityId)', () => {
    expect(GarminService.getPrimaryActivityFileExternalId({ summaryId: '22047215050-file' })).toBe(
      '22047215050'
    )
    expect(
      GarminService.getPrimaryActivityFileExternalId({
        activityId: 999,
        summaryId: 'summary-1-file'
      })
    ).toBe('summary-1')
    expect(GarminService.getPrimaryActivityFileExternalId({ activityId: 999 })).toBe('999')
  })

  it('stores body composition and metrics before a file failure reaches the worker', async () => {
    prismaMock.integration.findMany.mockResolvedValueOnce([garminRow()])
    const body = vi.spyOn(GarminService, 'processBodyComp').mockResolvedValue(undefined)
    const metrics = vi.spyOn(GarminService, 'processUserMetrics').mockResolvedValue(undefined)
    vi.spyOn(GarminService, 'processActivityFiles').mockRejectedValue(new Error('download failed'))
    const payload = {
      bodyComps: [{ weightInGrams: 70000 }],
      userMetrics: [{ vo2Max: 50 }],
      activityFiles: [{ activityId: 1 }]
    }
    await expect(GarminService.processUserSummaries('garmin-1', payload, null)).rejects.toThrow(
      'download failed'
    )
    expect(body).toHaveBeenCalledWith('user-1', payload.bodyComps)
    expect(metrics).toHaveBeenCalledWith('user-1', payload.userMetrics)
  })

  it('processes both activities and manuallyUpdatedActivities in the same push payload', async () => {
    prismaMock.integration.findMany.mockResolvedValueOnce([garminRow()])
    const processActivitiesSpy = vi
      .spyOn(GarminService, 'processActivities')
      .mockResolvedValue(undefined)

    await GarminService.processUserSummaries(
      'garmin-1',
      {
        activities: [{ userId: 'garmin-1', summaryId: 'a1' }],
        manuallyUpdatedActivities: [{ userId: 'garmin-1', summaryId: 'm1' }]
      },
      null
    )

    expect(processActivitiesSpy).toHaveBeenCalledWith(
      'user-1',
      [
        { userId: 'garmin-1', summaryId: 'a1' },
        { userId: 'garmin-1', summaryId: 'm1' }
      ],
      expect.anything(),
      null
    )
  })
})

describe('GarminService.resolveWellnessDate', () => {
  it('prefers Garmin calendarDate for date-only wellness records', () => {
    const date = GarminService.resolveWellnessDate({
      calendarDate: '2026-03-10',
      startTimeInSeconds: 1773097200
    })

    expect(date?.toISOString()).toBe('2026-03-10T00:00:00.000Z')
  })

  it('uses Garmin startTimeOffsetInSeconds to keep the user local day', () => {
    const date = GarminService.resolveWellnessDate(
      {
        startTimeInSeconds: Date.parse('2026-03-09T23:00:00.000Z') / 1000,
        startTimeOffsetInSeconds: 3600
      },
      {
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      }
    )

    expect(date?.toISOString()).toBe('2026-03-10T00:00:00.000Z')
  })

  it('falls back to UTC timestamp normalization when no offset is provided', () => {
    const date = GarminService.resolveWellnessDate(
      {
        startTimeInSeconds: Date.parse('2026-03-10T04:30:00.000Z') / 1000
      },
      {
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      }
    )

    expect(date?.toISOString()).toBe('2026-03-10T00:00:00.000Z')
  })
})

describe('extractGarminBodyBatteryScore', () => {
  it('prefers the most recent body battery value when available', () => {
    expect(
      extractGarminBodyBatteryScore({
        bodyBatteryMostRecentValue: 68,
        bodyBatteryHighestValue: 92
      })
    ).toBe(68)
  })

  it('falls back to the highest body battery value when that is all Garmin provides', () => {
    expect(
      extractGarminBodyBatteryScore({
        bodyBatteryHighestValue: 81
      })
    ).toBe(81)
  })

  it('clamps out-of-range values into the app recovery score range', () => {
    expect(
      extractGarminBodyBatteryScore({
        bodyBatteryCurrentValue: 123
      })
    ).toBe(100)
  })

  it('returns null when the Garmin daily record has no body battery fields', () => {
    expect(
      extractGarminBodyBatteryScore({
        averageStressLevel: 37
      })
    ).toBeNull()
  })

  it('falls back to Garmin readiness-style scores when body battery is not available', () => {
    expect(
      extractGarminBodyBatteryScore({
        trainingReadinessScore: 74
      })
    ).toBe(74)
  })
})

describe('extractGarminBodyBatteryScore (documented Garmin Health API fields)', () => {
  it('derives an absolute recovery level from Stress Details timeOffsetBodyBatteryValues', () => {
    // Real Garmin Stress Details push payloads sample Body Battery throughout the day as
    // { "<secondsSinceStartOfDay>": level }. The peak sample is the best documented proxy
    // for "how recovered" the user was (Body Battery is highest right after sleep/rest).
    expect(
      extractGarminBodyBatteryScore({
        userId: 'garmin-user-1',
        calendarDate: '2026-03-10',
        timeOffsetBodyBatteryValues: {
          '0': 62,
          '3600': 78,
          '7200': 55,
          '10800': 40
        }
      })
    ).toBe(78)
  })

  it('derives a net recovery percentage from Daily bodyBatteryChargedValue/bodyBatteryDrainedValue', () => {
    // Garmin Daily Summary only documents charged/drained deltas, not an absolute level.
    // Product rule: 50 (neutral) + netChange/2, clamped to 0-100.
    expect(
      extractGarminBodyBatteryScore({
        calendarDate: '2026-03-10',
        bodyBatteryChargedValue: 60,
        bodyBatteryDrainedValue: 40
      })
    ).toBe(60)
  })

  it('clamps a fully-drained day to 0 when only bodyBatteryDrainedValue is present', () => {
    expect(
      extractGarminBodyBatteryScore({
        bodyBatteryDrainedValue: 100
      })
    ).toBe(0)
  })

  it('clamps a fully-charged day to 100 when only bodyBatteryChargedValue is present', () => {
    expect(
      extractGarminBodyBatteryScore({
        bodyBatteryChargedValue: 100
      })
    ).toBe(100)
  })

  it('prefers the Stress Details time series over Daily charged/drained deltas when both are present', () => {
    expect(
      extractGarminBodyBatteryScore({
        timeOffsetBodyBatteryValues: { '0': 45, '3600': 90 },
        bodyBatteryChargedValue: 10,
        bodyBatteryDrainedValue: 80
      })
    ).toBe(90)
  })

  it('still falls back to the legacy non-standard fields when only those are present (kept for backward compatibility)', () => {
    expect(
      extractGarminBodyBatteryScore({
        bodyBatteryMostRecentValue: 68
      })
    ).toBe(68)
  })
})

describe('extractGarminReadinessScore', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])(
    'keeps a readiness of %i out of 100 at the low end of the scale',
    (trainingReadinessScore) => {
      expect(extractGarminReadinessScore({ trainingReadinessScore })).toBe(1)
    }
  )

  it('normalizes Garmin training readiness scores into the app readiness scale', () => {
    expect(
      extractGarminReadinessScore({
        trainingReadinessScore: 74
      })
    ).toBe(7)
  })

  it('supports nested Garmin score payloads', () => {
    expect(
      extractGarminReadinessScore({
        trainingReadiness: { value: 83 }
      })
    ).toBe(8)
  })

  it('returns null when Garmin does not include a readiness metric', () => {
    expect(
      extractGarminReadinessScore({
        bodyBatteryMostRecentValue: 68
      })
    ).toBeNull()
  })
})

describe('extractGarminSpO2Percentage', () => {
  it('reads direct Garmin daily SpO2 fields', () => {
    expect(
      extractGarminSpO2Percentage({
        averagePulseOx: 96.4
      })
    ).toBe(96.4)
  })

  it('derives SpO2 from Garmin sleep sample maps when no daily average is present', () => {
    expect(
      extractGarminSpO2Percentage({
        timeOffsetSleepSpo2: {
          60: 95,
          120: 97,
          180: 96
        }
      })
    ).toBe(96)
  })

  it('returns null when Garmin provides no usable SpO2 data', () => {
    expect(
      extractGarminSpO2Percentage({
        averageStressLevel: 18
      })
    ).toBeNull()
  })
})

describe('extractGarminActivityCadence (CW-97)', () => {
  it('extracts cycling cadence from bike cadence fields, unchanged from prior behavior', () => {
    const record = {
      activityType: 'ROAD_BIKING',
      averageBikeCadenceInRoundsPerMinute: 84.6,
      maxBikeCadenceInRoundsPerMinute: 102.3,
      // Should be ignored for a cycling activity even if present.
      averageRunCadenceInStepsPerMinute: 170,
      averageSwimCadenceInStrokesPerMinute: 32
    }

    expect(extractGarminActivityCadence(record, 'Ride')).toEqual({
      average: 84.6,
      max: 102.3
    })
  })

  it.each(['Run', 'TrailRun', 'VirtualRun'])('extracts the cadence of a %s in steps', (type) => {
    const record = {
      activityType: 'RUNNING',
      averageRunCadenceInStepsPerMinute: 172.4,
      maxRunCadenceInStepsPerMinute: 188.1,
      // A run summary has no bike cadence fields at all in real Garmin payloads.
      averageBikeCadenceInRoundsPerMinute: undefined
    }

    expect(extractGarminActivityCadence(record, type)).toEqual({
      average: 172.4,
      max: 188.1
    })
  })

  it('extracts swimming cadence from swim cadence fields', () => {
    const record = {
      activityType: 'LAP_SWIMMING',
      averageSwimCadenceInStrokesPerMinute: 31.5,
      maxSwimCadenceInStrokesPerMinute: 38
    }

    expect(extractGarminActivityCadence(record, 'Swim')).toEqual({
      average: 31.5,
      max: 38
    })
  })

  it('returns null cadence for activity types with no documented cadence fields', () => {
    const record = {
      activityType: 'STRENGTH_TRAINING'
    }

    expect(extractGarminActivityCadence(record, 'WeightTraining')).toEqual({
      average: null,
      max: null
    })
  })

  it('returns null cadence for a null/undefined record', () => {
    expect(extractGarminActivityCadence(null, 'Run')).toEqual({ average: null, max: null })
    expect(extractGarminActivityCadence(undefined, 'Ride')).toEqual({ average: null, max: null })
  })
})

describe('GarminService.processActivities cadence mapping (CW-97)', () => {
  it('maps run cadence into averageCadence/maxCadence for a running activity', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    ;(prismaMock as any).fitFile = { findUnique: vi.fn().mockResolvedValue(null) } as any

    const workoutRepoModule =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const upsertSpy = vi.spyOn(workoutRepoModule.workoutRepository, 'upsert').mockResolvedValue({
      record: { id: 'workout-run-1' } as any,
      isNew: true
    })

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)

    await GarminService.processActivities(
      'user-1',
      [
        {
          summaryId: 'activity-run-1',
          startTimeInSeconds: 1700000000,
          durationInSeconds: 1800,
          activityType: 'RUNNING',
          averageRunCadenceInStepsPerMinute: 175.8,
          maxRunCadenceInStepsPerMinute: 190.2,
          averageBikeCadenceInRoundsPerMinute: 999 // must not leak into a run's cadence
        }
      ],
      { id: 'int-1' }
    )

    expect(upsertSpy).toHaveBeenCalledWith(
      'user-1',
      'garmin',
      'activity-run-1',
      expect.objectContaining({ type: 'Run', averageCadence: 176, maxCadence: 190 }),
      expect.objectContaining({ type: 'Run', averageCadence: 176, maxCadence: 190 })
    )
  })

  it('maps swim cadence into averageCadence/maxCadence for a swimming activity', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    ;(prismaMock as any).fitFile = { findUnique: vi.fn().mockResolvedValue(null) } as any

    const workoutRepoModule =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const upsertSpy = vi.spyOn(workoutRepoModule.workoutRepository, 'upsert').mockResolvedValue({
      record: { id: 'workout-swim-1' } as any,
      isNew: true
    })

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)

    await GarminService.processActivities(
      'user-1',
      [
        {
          summaryId: 'activity-swim-1',
          startTimeInSeconds: 1700000000,
          durationInSeconds: 2400,
          activityType: 'LAP_SWIMMING',
          averageSwimCadenceInStrokesPerMinute: 30.6,
          maxSwimCadenceInStrokesPerMinute: 36.4
        }
      ],
      { id: 'int-1' }
    )

    expect(upsertSpy).toHaveBeenCalledWith(
      'user-1',
      'garmin',
      'activity-swim-1',
      expect.objectContaining({ type: 'Swim', averageCadence: 31, maxCadence: 36 }),
      expect.objectContaining({ type: 'Swim', averageCadence: 31, maxCadence: 36 })
    )
  })

  it('keeps mapping bike cadence into averageCadence/maxCadence for a cycling activity', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    ;(prismaMock as any).fitFile = { findUnique: vi.fn().mockResolvedValue(null) } as any

    const workoutRepoModule =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const upsertSpy = vi.spyOn(workoutRepoModule.workoutRepository, 'upsert').mockResolvedValue({
      record: { id: 'workout-ride-1' } as any,
      isNew: true
    })

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)

    await GarminService.processActivities(
      'user-1',
      [
        {
          summaryId: 'activity-ride-1',
          startTimeInSeconds: 1700000000,
          durationInSeconds: 3600,
          activityType: 'ROAD_BIKING',
          averageBikeCadenceInRoundsPerMinute: 85.2,
          maxBikeCadenceInRoundsPerMinute: 104.9
        }
      ],
      { id: 'int-1' }
    )

    expect(upsertSpy).toHaveBeenCalledWith(
      'user-1',
      'garmin',
      'activity-ride-1',
      expect.objectContaining({ type: 'Ride', averageCadence: 85, maxCadence: 105 }),
      expect.objectContaining({ type: 'Ride', averageCadence: 85, maxCadence: 105 })
    )
  })
})

describe('GarminService.processStressDetails', () => {
  it('persists a recognized recovery-bearing Stress Details summary instead of discarding it (CW-96)', async () => {
    const wellnessRepoModule =
      await import('../../../../../server/utils/repositories/wellnessRepository')
    const upsertSpy = vi
      .spyOn(wellnessRepoModule.wellnessRepository, 'upsert')
      .mockResolvedValue({ record: {} as any, isNew: true, isChanged: true })

    await GarminService.processStressDetails('user-1', [
      {
        userId: 'garmin-ext-1',
        calendarDate: '2026-03-10',
        startTimeInSeconds: 1773097200,
        startTimeOffsetInSeconds: 0,
        timeOffsetBodyBatteryValues: {
          '0': 40,
          '3600': 85,
          '7200': 60
        }
      }
    ])

    expect(upsertSpy).toHaveBeenCalledTimes(1)
    expect(upsertSpy).toHaveBeenCalledWith(
      'user-1',
      expect.any(Date),
      expect.objectContaining({ recoveryScore: 85 }),
      expect.objectContaining({ recoveryScore: 85 }),
      'garmin'
    )
  })

  it('skips Stress Details records with no usable date or recovery signal without throwing', async () => {
    const wellnessRepoModule =
      await import('../../../../../server/utils/repositories/wellnessRepository')
    const upsertSpy = vi
      .spyOn(wellnessRepoModule.wellnessRepository, 'upsert')
      .mockResolvedValue({ record: {} as any, isNew: true, isChanged: true })

    await GarminService.processStressDetails('user-1', [
      { calendarDate: '2026-03-10', averageStressLevel: 20 }
    ])

    expect(upsertSpy).not.toHaveBeenCalled()
  })
})

describe('GarminService.processBodyComp measurements', () => {
  it('records what Garmin sent, not what the merged record holds', async () => {
    const { wellnessRepository } =
      await import('../../../../../server/utils/repositories/wellnessRepository')
    const { bodyMeasurementService } =
      await import('../../../../../server/utils/services/bodyMeasurementService')
    vi.spyOn(wellnessRepository, 'getByDate').mockResolvedValue(null)
    vi.spyOn(wellnessRepository, 'upsert').mockResolvedValue({
      record: { id: 'wellness-1', date: new Date('2026-03-10'), weight: 70, bodyFat: 18 } as any,
      isNew: false,
      isChanged: true
    })
    let last = 1773097200
    const day = async () => ({ rawJson: { garminBodyComp: { weight: last } } })
    prismaMock.$transaction.mockImplementation(async (run: any) =>
      run({ $queryRaw: vi.fn(), wellness: { findUnique: day } })
    )
    const record = vi.spyOn(bodyMeasurementService, 'recordWellnessMetrics').mockResolvedValue()

    await GarminService.processBodyComp('user-1', [
      { measurementTimeInSeconds: 1773097200, weightInGrams: 71000 }
    ])

    expect(record).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ id: 'wellness-1', weight: 71, bodyFat: null }),
      'garmin',
      [],
      expect.anything()
    )

    // A later weigh-in was saved before this one reached Measurements
    last += 3600
    await GarminService.processBodyComp('user-1', [
      { measurementTimeInSeconds: 1773097200, weightInGrams: 71000 }
    ])
    expect(record.mock.lastCall![1]).toMatchObject({ weight: null })
  })
})

describe('GarminService.processBodyComp order', () => {
  it('keeps the later weigh-in of a day when an earlier one arrives afterwards', async () => {
    const { wellnessRepository } =
      await import('../../../../../server/utils/repositories/wellnessRepository')
    const { bodyMeasurementService } =
      await import('../../../../../server/utils/services/bodyMeasurementService')
    let stored: any = null
    prismaMock.$transaction.mockImplementation(async (run: any) =>
      run({ $queryRaw: vi.fn(), wellness: { findUnique: async () => stored } })
    )
    vi.spyOn(wellnessRepository, 'getByDate').mockImplementation(async () => stored)
    const upsert = vi
      .spyOn(wellnessRepository, 'upsert')
      .mockImplementation(async (_userId, date, data: any) => {
        stored = { id: 'wellness-1', date, ...data }
        return { record: stored, isNew: false, isChanged: true }
      })
    vi.spyOn(bodyMeasurementService, 'recordWellnessMetrics').mockResolvedValue()
    upsert.mockClear()

    const evening = { measurementTimeInSeconds: 1773165600, weightInGrams: 72000 }
    const morning = { measurementTimeInSeconds: 1773126000, weightInGrams: 70000 }
    await GarminService.processBodyComp('user-1', [evening])
    await GarminService.processBodyComp('user-1', [morning])
    expect(upsert).toHaveBeenCalledTimes(1)

    // A value only the earlier one has is still news
    await GarminService.processBodyComp('user-1', [{ ...morning, bodyFatInPercent: 19 }])
    expect(upsert.mock.calls[1]![2]).toMatchObject({ weight: null, bodyFat: 19 })
  })
})

describe('GarminService.runIngestGarmin', () => {
  const recovery = {
    userId: 'user-1',
    retryRanges: [
      {
        startTimestamp: 100,
        endTimestamp: 200,
        types: ['activities', 'dailies'] as ('activities' | 'dailies')[]
      }
    ]
  }

  async function mockRecovery() {
    prismaMock.integration.findUnique.mockResolvedValue(
      garminRow({ ingestWorkouts: true, settings: {} })
    )
    const api = await import('../../../../../server/utils/garmin')
    vi.spyOn(api, 'refreshGarminIntegrationPermissions').mockImplementation(async (row) => row)
    return {
      activities: vi.spyOn(api, 'fetchGarminActivities').mockResolvedValue([]),
      dailies: vi
        .spyOn(api, 'fetchGarminDailies')
        .mockRejectedValue(new Error('Garmin API error (403): denied'))
    }
  }

  it.each(['pull', 'backfill'])('records a partial sync when Garmin refuses a %s', async (path) => {
    const { dailies } = await mockRecovery()
    if (path === 'backfill') {
      dailies.mockRejectedValue(new Error('InvalidPullTokenException'))
      const api = await import('../../../../../server/utils/garmin')
      vi.spyOn(api, 'requestGarminBackfill').mockRejectedValue(
        new Error('Garmin Backfill API error (403): denied')
      )
    }
    await GarminService.runIngestGarmin(recovery)
    expect(prismaMock.integration.update.mock.lastCall?.[0].data).toMatchObject({
      syncStatus: 'SUCCESS',
      lastSyncAt: expect.any(Date),
      errorMessage: 'Garmin shared only some of the requested data.'
    })
  })

  it.each([401, 403])(
    'stops retries on authentication failure or total refusal (%i)',
    async (status) => {
      const { activities, dailies } = await mockRecovery()
      if (status === 401)
        dailies.mockRejectedValue(new Error('Garmin API error (401): unauthorized'))
      else activities.mockRejectedValue(new Error('Garmin API error (403): denied'))
      await expect(GarminService.runIngestGarmin(recovery)).rejects.toMatchObject({
        name: 'AbortTaskRunError'
      })
      expect(prismaMock.integration.update.mock.lastCall?.[0].data.syncStatus).toBe('FAILED')
    }
  )

  it.each([408, 429, 503])(
    'retries only temporary failures (%i) and retains the partial sync note',
    async (status) => {
      const { executeRegisteredTask } = await import('../../../../../server/utils/task-registry')
      const { activities } = await mockRecovery()
      activities.mockRejectedValueOnce(new Error(`Garmin API error (${status}): transient`))
      const updateRetryPayload = vi.fn()
      await expect(
        executeRegisteredTask('ingest-garmin', recovery, { updateRetryPayload })
      ).rejects.toThrow('transient')
      const retry = updateRetryPayload.mock.calls[0]![0]
      expect(retry.retryRanges[0].types).toEqual(['activities'])
      await GarminService.runIngestGarmin(retry)
      expect(prismaMock.integration.update.mock.lastCall?.[0].data.errorMessage).toBe(
        'Garmin shared only some of the requested data.'
      )
    }
  )

  it('counts what the attempts before a retry have saved', async () => {
    const { executeRegisteredTask } = await import('../../../../../server/utils/task-registry')
    const { activities, dailies } = await mockRecovery()
    dailies.mockResolvedValue([{}, {}] as any)
    const save = vi.spyOn(GarminService, 'processWellness').mockResolvedValue(undefined as any)
    activities.mockRejectedValueOnce(new Error('Garmin API error (503): transient'))
    const updateRetryPayload = vi.fn()
    await expect(
      executeRegisteredTask('ingest-garmin', recovery, { updateRetryPayload })
    ).rejects.toThrow('transient')

    const result = await GarminService.runIngestGarmin(updateRetryPayload.mock.calls[0]![0])
    expect(result.counts).toMatchObject({ dailies: 2, activities: 0 })
    expect(save).toHaveBeenCalledTimes(1)
    save.mockRestore()
  })

  it('retries only the activity slice that neither pull nor backfill recovered', async () => {
    const { executeRegisteredTask } = await import('../../../../../server/utils/task-registry')
    prismaMock.integration.findUnique.mockResolvedValue(
      garminRow({ ingestWorkouts: true, settings: {} })
    )
    const api = await import('../../../../../server/utils/garmin')
    vi.spyOn(api, 'refreshGarminIntegrationPermissions').mockImplementation(async (row) => row)
    for (const key of [
      'fetchGarminDailies',
      'fetchGarminSleeps',
      'fetchGarminHRV',
      'fetchGarminBodyComps',
      'fetchGarminUserMetrics'
    ] as const) {
      vi.spyOn(api, key).mockResolvedValue([])
    }
    const activities = vi
      .spyOn(api, 'fetchGarminActivities')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('InvalidPullTokenException'))
      .mockResolvedValue([])
    const backfill = vi
      .spyOn(api, 'requestGarminBackfill')
      .mockRejectedValue(new Error('unavailable'))
    const updateRetryPayload = vi.fn()
    const payload = { userId: 'user-1', startTimestamp: 100, endTimestamp: 100000 }
    await expect(
      executeRegisteredTask('ingest-garmin', payload, { updateRetryPayload })
    ).rejects.toThrow('activities [86500, 100000]: unavailable')
    expect(backfill).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'activities', 86500, 100000)
    expect(prismaMock.integration.update.mock.lastCall?.[0].data.syncStatus).toBe('FAILED')
    const retry = updateRetryPayload.mock.calls[0]![0]
    expect(retry.retryRanges).toEqual([
      { startTimestamp: 86500, endTimestamp: 100000, types: ['activities'] }
    ])
    await GarminService.runIngestGarmin(retry)
    expect(activities).toHaveBeenCalledTimes(3)
    expect(api.fetchGarminDailies).toHaveBeenCalledTimes(2)
  })

  it('triggers backfill when direct REST pulls fail with InvalidPullTokenException', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-123',
      userId: 'user-123',
      provider: 'garmin',
      ingestWorkouts: true,
      settings: {}
    })
    prismaMock.integration.update.mockResolvedValue({})

    const startBackfillSpy = vi.spyOn(GarminService, 'startBackfill').mockResolvedValue({
      status: 'success',
      requested: ['activities', 'dailies', 'sleeps', 'hrv', 'bodyComps', 'userMetrics'],
      failed: []
    })

    const fetchers = await import('../../../../../server/utils/garmin')
    vi.spyOn(fetchers, 'refreshGarminIntegrationPermissions').mockImplementation(
      async (int: any) => int
    )
    vi.spyOn(fetchers, 'fetchGarminDailies').mockRejectedValue(
      new Error('Garmin API error (400): InvalidPullTokenException failure')
    )
    vi.spyOn(fetchers, 'fetchGarminSleeps').mockRejectedValue(
      new Error('Garmin API error (400): InvalidPullTokenException failure')
    )
    vi.spyOn(fetchers, 'fetchGarminHRV').mockRejectedValue(
      new Error('Garmin API error (400): InvalidPullTokenException failure')
    )
    vi.spyOn(fetchers, 'fetchGarminBodyComps').mockRejectedValue(
      new Error('Garmin API error (400): InvalidPullTokenException failure')
    )
    vi.spyOn(fetchers, 'fetchGarminUserMetrics').mockRejectedValue(
      new Error('Garmin API error (400): InvalidPullTokenException failure')
    )
    vi.spyOn(fetchers, 'fetchGarminActivities').mockRejectedValue(
      new Error('Garmin API error (400): InvalidPullTokenException failure')
    )

    const result = await GarminService.runIngestGarmin({ userId: 'user-123' })

    expect(result.success).toBe(true)
    expect(result.backfillTriggered).toBe(true)
    expect(startBackfillSpy).toHaveBeenCalledWith('user-123', {
      startTimestamp: expect.any(Number),
      endTimestamp: expect.any(Number),
      types: ['dailies', 'sleeps', 'hrv', 'bodyComps', 'userMetrics', 'activities']
    })
    expect(prismaMock.integration.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'int-123' },
        data: expect.objectContaining({
          syncStatus: 'SUCCESS',
          errorMessage: expect.stringContaining('Direct pull restricted by Garmin Health API')
        })
      })
    )
  })
})

describe('GarminService.runIngestGarmin with wellness turned off', () => {
  it('fails when the only request it makes fails', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-123',
      userId: 'user-123',
      provider: 'garmin',
      ingestWorkouts: true,
      settings: { ingestWellness: false }
    })
    prismaMock.integration.update.mockReset().mockResolvedValue({})
    const fetchers = await import('../../../../../server/utils/garmin')
    vi.spyOn(fetchers, 'refreshGarminIntegrationPermissions').mockImplementation(
      async (int: any) => int
    )
    vi.spyOn(fetchers, 'fetchGarminActivities').mockRejectedValue(new Error('Garmin is down'))

    await expect(GarminService.runIngestGarmin({ userId: 'user-123' })).rejects.toThrow(
      'Garmin is down'
    )
    expect(prismaMock.integration.update.mock.lastCall?.[0].data.syncStatus).toBe('FAILED')
  })
})

describe('GarminService activity push stream & file ingestion', () => {
  it('does not attempt direct REST file download during processActivities when pullToken is absent', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    ;(prismaMock as any).fitFile = { findUnique: vi.fn().mockResolvedValue(null) } as any

    const garminModule = await import('../../../../../server/utils/garmin')
    const fetchFileSpy = vi
      .spyOn(garminModule, 'fetchGarminActivityFile')
      .mockResolvedValue(Buffer.from('fake'))

    const workoutRepoModule =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const upsertSpy = vi.spyOn(workoutRepoModule.workoutRepository, 'upsert').mockResolvedValue({
      record: { id: 'workout-100' } as any,
      isNew: true
    })

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)

    await GarminService.processActivities(
      'user-1',
      [
        {
          summaryId: 'activity-100',
          startTimeInSeconds: 1700000000,
          durationInSeconds: 1800,
          activityType: 'RUNNING'
        }
      ],
      { id: 'int-1' }
    )

    expect(fetchFileSpy).not.toHaveBeenCalled()
    expect(upsertSpy).toHaveBeenCalledWith(
      'user-1',
      'garmin',
      'activity-100',
      expect.objectContaining({ externalId: 'activity-100', source: 'garmin' }),
      expect.objectContaining({ externalId: 'activity-100', source: 'garmin' })
    )
  })

  it('downloads FIT file directly and creates workout when activityFiles push arrives out-of-order', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    ;(prismaMock as any).workout = {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue({ rawJson: null }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({})
    } as any
    ;(prismaMock as any).fitFile = {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({})
    } as any

    const garminModule = await import('../../../../../server/utils/garmin')
    const fetchByCallbackSpy = vi
      .spyOn(garminModule, 'fetchGarminActivityFileByCallbackUrl')
      .mockResolvedValue(Buffer.from('fake-fit-bytes'))

    const workoutRepoModule =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const upsertSpy = vi.spyOn(workoutRepoModule.workoutRepository, 'upsert').mockResolvedValue({
      record: { id: 'workout-early-1', externalId: '23703759997' } as any,
      isNew: true
    })

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'upsert').mockResolvedValue({} as any)

    const fitModule = await import('../../../../../server/utils/fit')
    vi.spyOn(fitModule, 'parseFitFile').mockResolvedValue({
      sessions: [
        {
          start_time: new Date(),
          total_timer_time: 1800,
          sport: 'running'
        }
      ],
      records: []
    } as any)

    await GarminService.processActivityFiles(
      'user-1',
      [
        {
          activityId: 23703759997,
          callbackURL:
            'https://apis.garmin.com/wellness-api/rest/activityFile?id=23703759997&token=abc123token'
        }
      ],
      { id: 'int-1' }
    )

    expect(fetchByCallbackSpy).toHaveBeenCalledWith(
      { id: 'int-1' },
      'https://apis.garmin.com/wellness-api/rest/activityFile?id=23703759997&token=abc123token'
    )
    expect(upsertSpy).toHaveBeenCalledWith(
      'user-1',
      'garmin',
      '23703759997',
      expect.objectContaining({ externalId: '23703759997', source: 'garmin' }),
      expect.objectContaining({ externalId: '23703759997', source: 'garmin' })
    )
  })

  it('does not retry parser failures with or without a summary, but retries a failed download', async () => {
    const api = await import('../../../../../server/utils/garmin')
    const fit = await import('../../../../../server/utils/fit')
    const { workoutStreamRepository } =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    ;(prismaMock as any).workout = {
      findFirst: vi.fn(async ({ where }: any) =>
        where.externalId.in[0] === '1' ? null : { id: 'w', externalId: '2' }
      )
    }
    ;(prismaMock as any).fitFile = { findUnique: vi.fn(async () => null), upsert: vi.fn() }
    vi.spyOn(workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)
    const parse = vi.spyOn(fit, 'parseFitFile').mockRejectedValue(new Error('unreadable'))
    const download = vi
      .spyOn(api, 'fetchGarminActivityFileByCallbackUrl')
      .mockResolvedValue(Buffer.from('bad'))
    const files = [1, 2].map((activityId) => ({ activityId, callbackURL: 'url' + activityId }))
    await expect(GarminService.processActivityFiles('u', files, {})).resolves.toBeUndefined()
    expect(parse).toHaveBeenCalledTimes(2)
    const timeout = new Error('timeout')
    download.mockRejectedValueOnce(timeout)
    await expect(GarminService.processActivityFiles('u', files, {})).rejects.toMatchObject({
      errors: [timeout]
    })
  })

  it('removes unreadable files from a delivery retried for another download', async () => {
    prismaMock.integration.findMany.mockResolvedValue([garminRow()])
    ;(prismaMock as any).workout = { findFirst: vi.fn(async () => null) }
    const api = await import('../../../../../server/utils/garmin')
    const fit = await import('../../../../../server/utils/fit')
    vi.spyOn(fit, 'parseFitFile').mockRejectedValue(new Error('bad bytes'))
    vi.spyOn(api, 'fetchGarminActivityFileByCallbackUrl')
      .mockResolvedValueOnce(Buffer.from('bad'))
      .mockRejectedValueOnce(new Error('timeout'))
    const activityFiles = [1, 2].map((activityId) => ({
      userId: 'garmin-1',
      activityId,
      callbackURL: 'url' + activityId
    }))
    const updateRetryPayload = vi.fn()
    await expect(
      GarminService.processWebhookEvent({ activityFiles }, { updateRetryPayload })
    ).rejects.toThrow()
    expect(updateRetryPayload).toHaveBeenCalledWith({ activityFiles: [activityFiles[1]] })
  })

  it('finishes the batch and skips completed files when retrying failed downloads', async () => {
    const garmin = await import('../../../../../server/utils/garmin')
    const { workoutStreamRepository } =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    const completed = new Set<string>()
    ;(prismaMock as any).workout = {
      findFirst: vi.fn().mockImplementation(({ where }) => {
        const id = where.externalId.in[0]
        return id === '1' ? null : { id, externalId: id }
      })
    }
    ;(prismaMock as any).fitFile = {
      findUnique: vi
        .fn()
        .mockImplementation(({ where }) => (completed.has(where.workoutId) ? { id: 'fit' } : null))
    }
    vi.spyOn(workoutStreamRepository, 'existsByWorkoutId').mockImplementation(async (id) =>
      completed.has(id)
    )
    const download = vi
      .spyOn(garmin, 'fetchGarminActivityFileByCallbackUrl')
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue(Buffer.from('fit'))
    const save = vi
      .spyOn(GarminService, 'ingestFitArtifactsForWorkout')
      .mockImplementation(async (_, id) => {
        completed.add(id)
      })
    const batch = [1, 2, 3].map((activityId) => ({ activityId, callbackURL: 'url' + activityId }))
    await expect(GarminService.processActivityFiles('u', batch, {})).rejects.toMatchObject({
      errors: [expect.any(Error), expect.any(Error)]
    })
    expect(completed).toEqual(new Set(['3']))
    await GarminService.processActivityFiles('u', batch.slice(1), {})
    expect(download).toHaveBeenCalledTimes(4)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('marks file ingestion expired and requests backfill when activityFiles download token is invalid', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    ;(prismaMock as any).workout = {
      findFirst: vi.fn().mockResolvedValue({
        id: 'workout-expired-1',
        externalId: '23772550387',
        date: new Date('2026-07-01T10:00:00.000Z')
      }),
      findUnique: vi.fn().mockResolvedValue({
        rawJson: { activityName: 'Morning Run' }
      }),
      update: vi.fn().mockResolvedValue({})
    } as any
    ;(prismaMock as any).fitFile = {
      findUnique: vi.fn().mockResolvedValue(null)
    } as any

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)

    const garminModule = await import('../../../../../server/utils/garmin')
    vi.spyOn(garminModule, 'fetchGarminActivityFileByCallbackUrl').mockRejectedValue(
      new garminModule.GarminDownloadTokenExpiredError(
        'Garmin File API error (400): Invalid download token',
        400
      )
    )
    const backfillSpy = vi
      .spyOn(garminModule, 'requestGarminBackfill')
      .mockResolvedValue({ success: true } as any)

    await expect(
      GarminService.processActivityFiles(
        'user-1',
        [
          {
            activityId: 23772550387,
            startTimeInSeconds: 1_720_000_000,
            callbackURL:
              'https://apis.garmin.com/wellness-api/rest/activityFile?id=23772550387&token=stale'
          }
        ],
        { id: 'int-1' }
      )
    ).resolves.toBeUndefined()

    expect((prismaMock as any).workout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'workout-expired-1' },
        data: expect.objectContaining({
          rawJson: expect.objectContaining({
            activityName: 'Morning Run',
            garminFileIngestion: expect.objectContaining({
              status: 'download_token_expired',
              retryable: true,
              externalId: '23772550387'
            })
          })
        })
      })
    )
    expect(backfillSpy).toHaveBeenCalledWith(
      { id: 'int-1' },
      'activities',
      1_720_000_000 - 3600,
      expect.any(Number)
    )
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('download token expired'),
      expect.objectContaining({ workoutId: 'workout-expired-1' })
    )
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('handles expired download tokens during processActivities without failing the batch', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    ;(prismaMock as any).fitFile = { findUnique: vi.fn().mockResolvedValue(null) } as any
    ;(prismaMock as any).workout = {
      findUnique: vi.fn().mockResolvedValue({ rawJson: {}, tss: 40 }),
      update: vi.fn().mockResolvedValue({})
    } as any

    const garminModule = await import('../../../../../server/utils/garmin')
    vi.spyOn(garminModule, 'fetchGarminActivityFile').mockRejectedValue(
      new Error('Garmin File API error (400): Invalid download token')
    )
    const backfillSpy = vi
      .spyOn(garminModule, 'requestGarminBackfill')
      .mockResolvedValue({ success: true } as any)

    const workoutRepoModule =
      await import('../../../../../server/utils/repositories/workoutRepository')
    vi.spyOn(workoutRepoModule.workoutRepository, 'upsert').mockResolvedValue({
      record: { id: 'workout-200', externalId: 'activity-200' } as any,
      isNew: true
    })

    const streamRepoModule =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(streamRepoModule.workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(false)

    await expect(
      GarminService.processActivities(
        'user-1',
        [
          {
            summaryId: 'activity-200',
            startTimeInSeconds: 1_720_000_100,
            durationInSeconds: 1800,
            activityType: 'RUNNING'
          }
        ],
        { id: 'int-1' },
        'stale-pull-token'
      )
    ).resolves.toBeUndefined()

    expect((prismaMock as any).workout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'workout-200' },
        data: expect.objectContaining({
          rawJson: expect.objectContaining({
            garminFileIngestion: expect.objectContaining({
              status: 'download_token_expired',
              retryable: true,
              externalId: 'activity-200'
            })
          })
        })
      })
    )
    expect(backfillSpy).toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })
})

// CW-99: Integration(provider, externalUserId) unique index + P2002 handling.
describe('isGarminExternalUserIdConflict', () => {
  it('detects a driver-adapter P2002 error, stripping the quote artifact Postgres adds to camelCase field names', () => {
    // This is the exact shape captured from a real Postgres 16 +
    // @prisma/adapter-pg 7.8.0 violation of the multi-column
    // Integration_provider_externalUserId_key index: the "provider" entry is
    // clean, but "externalUserId" comes back with literal embedded quotes
    // because Postgres quotes camelCase identifiers when rendering the index
    // definition and the driver adapter does not strip them.
    const dbError = {
      code: 'P2002',
      meta: {
        modelName: 'Integration',
        driverAdapterError: {
          name: 'DriverAdapterError',
          cause: {
            originalCode: '23505',
            originalMessage:
              'duplicate key value violates unique constraint "Integration_provider_externalUserId_key"',
            kind: 'UniqueConstraintViolation',
            constraint: { fields: ['provider', '"externalUserId"'] }
          }
        }
      }
    }

    expect(isGarminExternalUserIdConflict(dbError)).toBe(true)
  })

  it('detects the @prisma/adapter-pg 7.10+ P2002 shape that names the violated index', () => {
    // Since @prisma/adapter-pg 7.10.0 a Postgres 23505 is reported as
    // `constraint: { index: <constraint name> }` with no `fields`, and
    // @prisma/client copies the table name onto `meta.table`.
    const dbError = {
      code: 'P2002',
      meta: {
        modelName: 'Integration',
        table: 'Integration',
        driverAdapterError: {
          name: 'DriverAdapterError',
          cause: {
            originalCode: '23505',
            originalMessage:
              'duplicate key value violates unique constraint "Integration_provider_externalUserId_key"',
            kind: 'UniqueConstraintViolation',
            constraint: { index: 'Integration_provider_externalUserId_key' },
            table: 'Integration'
          }
        }
      }
    }

    expect(isGarminExternalUserIdConflict(dbError)).toBe(true)
  })

  it('ignores the @prisma/adapter-pg 7.10+ P2002 shape for an unrelated index', () => {
    const dbError = {
      code: 'P2002',
      meta: {
        driverAdapterError: {
          cause: {
            kind: 'UniqueConstraintViolation',
            constraint: { index: 'Integration_userId_provider_key' }
          }
        }
      }
    }

    expect(isGarminExternalUserIdConflict(dbError)).toBe(false)
  })

  it('detects a classic-engine-shaped P2002 error (meta.target)', () => {
    const dbError = {
      code: 'P2002',
      meta: { target: ['provider', 'externalUserId'] }
    }

    expect(isGarminExternalUserIdConflict(dbError)).toBe(true)
  })

  it('ignores P2002 on an unrelated constraint, e.g. Integration_userId_provider_key', () => {
    const dbError = {
      code: 'P2002',
      meta: {
        driverAdapterError: {
          cause: { constraint: { fields: ['"userId"', 'provider'] } }
        }
      }
    }

    expect(isGarminExternalUserIdConflict(dbError)).toBe(false)
  })

  it('ignores non-P2002 errors and malformed error shapes', () => {
    expect(isGarminExternalUserIdConflict(new Error('boom'))).toBe(false)
    expect(isGarminExternalUserIdConflict({ code: 'P2025' })).toBe(false)
    expect(isGarminExternalUserIdConflict(null)).toBe(false)
    expect(isGarminExternalUserIdConflict(undefined)).toBe(false)
    expect(isGarminExternalUserIdConflict({ code: 'P2002' })).toBe(false)
    expect(isGarminExternalUserIdConflict({ code: 'P2002', meta: {} })).toBe(false)
  })
})

describe('CW-99: concurrent Garmin OAuth callback race', () => {
  // Mirrors the try/catch structure in
  // server/api/integrations/garmin/callback.get.ts: an application-level
  // findFirst pre-check, then an upsert whose P2002 is interpreted with the
  // real isGarminExternalUserIdConflict guard under test. This proves the
  // exported guard, wired the way the callback wires it, turns a raw DB
  // constraint violation into a clean "already linked" outcome instead of an
  // unhandled crash.
  async function runGarminCallbackUpsert(userId: string, externalUserId: string) {
    const existingOwner = await prismaMock.integration.findFirst({
      where: { provider: 'garmin', externalUserId, NOT: { userId } },
      select: { userId: true }
    })

    if (existingOwner) {
      return { outcome: 'already-linked' as const }
    }

    try {
      const integration = await prismaMock.integration.upsert({
        where: { userId_provider: { userId, provider: 'garmin' } },
        create: { userId, provider: 'garmin', externalUserId },
        update: { externalUserId }
      })
      return { outcome: 'linked' as const, integration }
    } catch (dbError: any) {
      if (isGarminExternalUserIdConflict(dbError)) {
        return { outcome: 'already-linked' as const }
      }
      throw dbError
    }
  }

  it('gives the second of two concurrent callbacks for the same externalUserId a clean already-linked outcome, not a crash or a duplicate row', async () => {
    const externalUserId = 'garmin-ext-race-1'
    const driverAdapterP2002 = {
      code: 'P2002',
      meta: {
        modelName: 'Integration',
        driverAdapterError: {
          cause: {
            originalCode: '23505',
            kind: 'UniqueConstraintViolation',
            constraint: { fields: ['provider', '"externalUserId"'] }
          }
        }
      }
    }

    // Both requests race past the pre-check before either has written.
    prismaMock.integration.findFirst.mockResolvedValue(null)

    // First writer wins the DB-level race and succeeds.
    prismaMock.integration.upsert.mockResolvedValueOnce({
      id: 'int-user-a',
      userId: 'user-a',
      provider: 'garmin',
      externalUserId
    })
    // Second writer loses the race: the unique index added in CW-99 rejects
    // the write with P2002 instead of silently creating a duplicate mapping.
    prismaMock.integration.upsert.mockRejectedValueOnce(driverAdapterP2002)

    const [resultA, resultB] = await Promise.all([
      runGarminCallbackUpsert('user-a', externalUserId),
      runGarminCallbackUpsert('user-b', externalUserId)
    ])

    expect(resultA).toEqual({
      outcome: 'linked',
      integration: { id: 'int-user-a', userId: 'user-a', provider: 'garmin', externalUserId }
    })
    expect(resultB).toEqual({ outcome: 'already-linked' })
    expect(prismaMock.integration.upsert).toHaveBeenCalledTimes(2)
  })

  it('rethrows unrelated database errors instead of masking them as already-linked', async () => {
    prismaMock.integration.findFirst.mockResolvedValue(null)
    prismaMock.integration.upsert.mockRejectedValueOnce(new Error('connection reset'))

    await expect(runGarminCallbackUpsert('user-c', 'garmin-ext-2')).rejects.toThrow(
      'connection reset'
    )
  })
})

describe('CW-1051: runIngestGarmin when historical data was not shared', () => {
  it('does not overwrite the explanation with "backfill requested"', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-123',
      userId: 'user-123',
      provider: 'garmin',
      ingestWorkouts: true,
      settings: {}
    })
    prismaMock.integration.update.mockReset().mockResolvedValue({})
    vi.spyOn(GarminService, 'startBackfill').mockResolvedValue({
      status: 'history-not-shared',
      requested: [],
      failed: []
    })

    const fetchers = await import('../../../../../server/utils/garmin')
    vi.spyOn(fetchers, 'refreshGarminIntegrationPermissions').mockImplementation(
      async (int: any) => int
    )
    for (const fetcher of [
      'fetchGarminDailies',
      'fetchGarminSleeps',
      'fetchGarminHRV',
      'fetchGarminBodyComps',
      'fetchGarminUserMetrics',
      'fetchGarminActivities'
    ] as const) {
      vi.spyOn(fetchers, fetcher).mockRejectedValue(new Error('InvalidPullTokenException'))
    }

    const result = await GarminService.runIngestGarmin({ userId: 'user-123' })

    expect(result.backfillTriggered).toBe(false)
    const finalWrite = prismaMock.integration.update.mock.lastCall?.[0]
    expect(finalWrite.data.syncStatus).toBe('SUCCESS')
    expect(finalWrite.data.errorMessage).toBeUndefined()
  })
})

describe('CW-1117: the missing-history explanation stays until reconnect', () => {
  it('is excluded when a permissions webhook clears messages', async () => {
    prismaMock.integration.updateMany.mockReset().mockResolvedValue({ count: 1 })
    prismaMock.integration.findMany.mockResolvedValue([garminRow()])
    prismaMock.integration.findUnique.mockResolvedValue(garminRow())
    vi.stubGlobal('fetch', garminAnswers(200, ['ACTIVITY_EXPORT']))

    await GarminService.processUserPermissionChanges([{ userId: 'garmin-1' }])

    const [scopeWrite, clearWrite] = prismaMock.integration.updateMany.mock.calls.map((c) => c[0])
    expect(scopeWrite.data).not.toHaveProperty('errorMessage')
    expect(clearWrite.where.errorMessage).toEqual({ not: GARMIN_HISTORY_NOT_SHARED_MESSAGE })
    vi.unstubAllGlobals()
  })

  it('survives a later successful sync', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-123',
      userId: 'user-123',
      provider: 'garmin',
      ingestWorkouts: true,
      settings: {},
      errorMessage: GARMIN_HISTORY_NOT_SHARED_MESSAGE
    })
    prismaMock.integration.update.mockReset().mockResolvedValue({})
    const fetchers = await import('../../../../../server/utils/garmin')
    vi.spyOn(fetchers, 'refreshGarminIntegrationPermissions').mockImplementation(
      async (int: any) => int
    )
    for (const fetcher of [
      'fetchGarminDailies',
      'fetchGarminSleeps',
      'fetchGarminHRV',
      'fetchGarminBodyComps',
      'fetchGarminUserMetrics',
      'fetchGarminActivities'
    ] as const) {
      vi.spyOn(fetchers, fetcher).mockResolvedValue([])
    }

    await GarminService.runIngestGarmin({ userId: 'user-123' })

    const finalWrite = prismaMock.integration.update.mock.lastCall?.[0]
    expect(finalWrite.data.syncStatus).toBe('SUCCESS')
    expect(finalWrite.data.errorMessage).toBeUndefined()
  })
})

describe('CW-95: GarminService.startBackfill result reporting', () => {
  const BACKFILL_TYPES = [
    'activities',
    'dailies',
    'sleeps',
    'hrv',
    'bodyComps',
    'userMetrics'
  ] as const

  async function garminModule() {
    return await import('../../../../../server/utils/garmin')
  }

  it('reports a missing integration instead of silently returning success', async () => {
    prismaMock.integration.findUnique.mockResolvedValue(null)
    const fetchers = await garminModule()
    const backfillSpy = vi.spyOn(fetchers, 'requestGarminBackfill')

    const result = await GarminService.startBackfill('user-without-garmin')

    expect(result).toEqual({ status: 'no-integration', requested: [], failed: [] })
    expect(backfillSpy).not.toHaveBeenCalled()
  })

  it('reports total failure when every backfill request is rejected', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-1',
      userId: 'user-1',
      provider: 'garmin'
    })
    const fetchers = await garminModule()
    vi.spyOn(fetchers, 'requestGarminBackfill').mockRejectedValue(
      new Error('Garmin Backfill API error (403): User not registered with consumer')
    )

    const result = await GarminService.startBackfill('user-1')

    expect(result.status).toBe('failed')
    expect(result.requested).toEqual([])
    expect(result.failed.map((f) => f.type)).toEqual([...BACKFILL_TYPES])
    expect(result.failed[0]?.error).toContain('User not registered with consumer')
  })

  it('reports partial success with the exact types that succeeded and failed', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-1',
      userId: 'user-1',
      provider: 'garmin'
    })
    const fetchers = await garminModule()
    vi.spyOn(fetchers, 'requestGarminBackfill').mockImplementation(async (_int, type) => {
      if (type === 'hrv' || type === 'bodyComps') {
        throw new Error(`Garmin Backfill API error (400): ${type} not permitted`)
      }
      return { success: true }
    })

    const result = await GarminService.startBackfill('user-1')

    expect(result.status).toBe('partial')
    expect(result.requested).toEqual(['activities', 'dailies', 'sleeps', 'userMetrics'])
    expect(result.failed).toEqual([
      { type: 'hrv', error: 'Garmin Backfill API error (400): hrv not permitted' },
      { type: 'bodyComps', error: 'Garmin Backfill API error (400): bodyComps not permitted' }
    ])
  })

  it('reports full success for every requested type', async () => {
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'int-1',
      userId: 'user-1',
      provider: 'garmin'
    })
    const fetchers = await garminModule()
    const backfillSpy = vi
      .spyOn(fetchers, 'requestGarminBackfill')
      .mockResolvedValue({ success: true })

    const result = await GarminService.startBackfill('user-1')

    expect(result).toEqual({ status: 'success', requested: [...BACKFILL_TYPES], failed: [] })
    expect(backfillSpy).toHaveBeenCalledTimes(BACKFILL_TYPES.length)
  })
})

describe('CW-95: garmin-backfill task surfaces backfill status to the platform', () => {
  async function runBackfillTask(userId: string) {
    const { garminBackfillTask } = await import('../../../../../trigger/garmin-backfill')
    return await (garminBackfillTask as any).run({ userId, delaySeconds: 0 })
  }

  it('fails the task when the user has no Garmin integration', async () => {
    vi.spyOn(GarminService, 'startBackfill').mockResolvedValue({
      status: 'no-integration',
      requested: [],
      failed: []
    })

    await expect(runBackfillTask('user-without-garmin')).rejects.toThrow(
      /no Garmin integration found for user user-without-garmin/
    )
  })

  it('fails the task when every backfill request fails', async () => {
    vi.spyOn(GarminService, 'startBackfill').mockResolvedValue({
      status: 'failed',
      requested: [],
      failed: [
        { type: 'activities', error: 'boom-activities' },
        { type: 'dailies', error: 'boom-dailies' }
      ]
    })

    await expect(runBackfillTask('user-1')).rejects.toThrow(
      /all 2 backfill requests were rejected .*boom-activities.*boom-dailies/s
    )
  })

  it('succeeds with an explicit summary when only some types fail', async () => {
    vi.spyOn(GarminService, 'startBackfill').mockResolvedValue({
      status: 'partial',
      requested: ['activities', 'dailies'],
      failed: [{ type: 'hrv', error: 'hrv not permitted' }]
    })

    const result = await runBackfillTask('user-1')

    expect(result).toEqual({
      success: true,
      status: 'partial',
      requested: ['activities', 'dailies'],
      failed: [{ type: 'hrv', error: 'hrv not permitted' }]
    })
  })

  it('keeps reporting success for a fully successful backfill', async () => {
    vi.spyOn(GarminService, 'startBackfill').mockResolvedValue({
      status: 'success',
      requested: ['activities', 'dailies', 'sleeps', 'hrv', 'bodyComps', 'userMetrics'],
      failed: []
    })

    const result = await runBackfillTask('user-1')

    expect(result).toMatchObject({ success: true, status: 'success', failed: [] })
    expect(result.requested).toHaveLength(6)
  })
})

describe('Garmin power metrics do not depend on delivery order (CW-837)', () => {
  const summary = {
    summaryId: '555',
    activityName: 'Evening ride',
    activityType: 'CYCLING',
    startTimeInSeconds: 1700000000,
    durationInSeconds: 1800
  }
  const file = { activityId: 555, callbackURL: 'https://apis.garmin.com/file?id=555&token=t' }
  const power = { averageWatts: 200, maxWatts: 500, normalizedPower: 220 }
  let row: Record<string, any> | null
  let fit: Record<string, any>
  let streamUpsert: ReturnType<typeof vi.spyOn>

  const steps = {
    summary: () => GarminService.processActivities('user-1', [summary], { id: 'int-1' }),
    fit: () => GarminService.processActivityFiles('user-1', [file], { id: 'int-1' })
  }

  beforeEach(async () => {
    row = null
    let hasFile = false
    const session = {
      start_time: new Date(1700000000000),
      total_timer_time: 1800,
      sport: 'cycling',
      avg_power: 200,
      max_power: 500,
      normalized_power: 220
    }
    fit = { sessions: [session], records: [] }
    prismaMock.user.findUnique.mockResolvedValue({ dashboardSettings: {} })
    Object.assign(prismaMock, {
      workout: {
        findFirst: vi.fn(async () => row),
        findUnique: vi.fn(
          async () => row && { tss: null, trainingLoad: null, trimp: null, hrLoad: null, ...row }
        ),
        findUniqueOrThrow: vi.fn(async () => ({ ...row })),
        update: vi.fn(async ({ data }: any) => Object.assign(row!, data)),
        updateMany: vi.fn(async ({ data }: any) => Object.assign(row!, data))
      },
      plannedWorkout: { updateMany: vi.fn() },
      fitFile: {
        findUnique: vi.fn(async () =>
          hasFile ? { id: 'file-1', fileData: Buffer.from('fit') } : null
        ),
        upsert: vi.fn(async () => {
          hasFile = true
        })
      }
    })

    prismaMock.$transaction.mockImplementation(async (run: any) => run(prismaMock))
    const garmin = await import('../../../../../server/utils/garmin')
    vi.spyOn(garmin, 'fetchGarminActivityFileByCallbackUrl').mockResolvedValue(Buffer.from('fit'))
    const fitModule = await import('../../../../../server/utils/fit')
    vi.spyOn(fitModule, 'parseFitFile').mockImplementation(async () => fit as any)
    const { workoutRepository } =
      await import('../../../../../server/utils/repositories/workoutRepository')
    vi.spyOn(workoutRepository, 'upsert').mockImplementation((async (...args: any[]) => {
      const defined = Object.entries(args[4]).filter(([, value]) => value !== undefined)
      row = Object.assign(row ?? { id: 'workout-1' }, Object.fromEntries(defined))
      return { record: row, isNew: false }
    }) as any)
    const { workoutStreamRepository } =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(workoutStreamRepository, 'existsByWorkoutId').mockImplementation(async () => hasFile)
    streamUpsert = vi.spyOn(workoutStreamRepository, 'upsert').mockResolvedValue({} as any)
  })

  it.each([
    [['summary', 'fit', 'fit', 'summary']],
    [['fit', 'summary', 'fit']]
  ] as (keyof typeof steps)[][][])('stores them for %s', async (order) => {
    for (const step of order) await steps[step]()

    expect(row).toMatchObject({
      ...power,
      id: 'workout-1',
      externalId: '555',
      source: 'garmin',
      title: 'Evening ride',
      date: new Date(1700000000000)
    })
    expect(streamUpsert).toHaveBeenCalledTimes(1)
    // The parsed file is released once it has been stored.
    expect(fit.sessions).toHaveLength(0)
  })

  describe('training load (CW-1212)', () => {
    // Heart rate for the calculation from streams; the estimate needs only the summary.
    const bpm = Array.from({ length: 1800 }, () => 150)
    beforeEach(async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        dashboardSettings: {},
        maxHr: 200,
        restingHr: 100
      })
      const { workoutStreamRepository } =
        await import('../../../../../server/utils/repositories/workoutStreamRepository')
      vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockImplementation(async () =>
        streamUpsert.mock.calls.length > 0 ? ({ heartrate: bpm } as any) : null
      )
      Object.assign(summary, { averageHeartRateInBeatsPerMinute: 150 })
    })
    afterEach(() => {
      delete (summary as any).averageHeartRateInBeatsPerMinute
      summary.durationInSeconds = 1800
    })
    const estimate = 28
    const fromStreams = 21

    it.each([
      [['summary', 'fit', 'summary']],
      [['fit', 'summary']],
      [['summary', 'summary', 'fit']]
    ] as (keyof typeof steps)[][][])('ends with the one of the streams for %s', async (order) => {
      for (const step of order) await steps[step]()
      expect(row).toMatchObject({ tss: fromStreams })
      expect(calculateWorkoutStress).toHaveBeenCalledWith('workout-1', 'user-1')
    })

    it('updates an estimate with a corrected summary, and still replaces it later', async () => {
      await steps.summary()
      expect(row).toMatchObject({ tss: estimate, tssEstimate: estimate })
      summary.durationInSeconds = 3600
      await steps.summary()
      expect(row).toMatchObject({ tss: 56, tssEstimate: 56 })
      await steps.fit()
      expect(row).toMatchObject({ tss: 2 * fromStreams })
    })

    it('prefers the one of the device to an estimate', async () => {
      fit.sessions[0].training_stress_score = 55
      await steps.summary()
      await steps.fit()
      expect(row).toMatchObject({ tss: 55 })
    })

    it('keeps a 0 that the athlete entered', async () => {
      fit.sessions[0].training_stress_score = 55
      await steps.summary()
      Object.assign(row!, { tss: 0, manuallyEditedFields: ['tss', 'trainingLoad'] })
      await steps.fit()
      await steps.summary()
      expect(row).toMatchObject({ tss: 0 })
    })

    it('keeps one that came from elsewhere', async () => {
      await steps.summary()
      row!.tss = 70
      await steps.fit()
      await steps.summary()
      expect(row).toMatchObject({ tss: 70 })
    })
  })

  describe('with all sessions of a triathlon in the file (CW-1178)', () => {
    const at = (min: number) => new Date(1700000000000 + min * 60_000)
    beforeEach(async () => {
      // Every read gives a fresh result, because it is released once stored.
      const fitModule = await import('../../../../../server/utils/fit')
      vi.spyOn(fitModule, 'parseFitFile').mockImplementation(
        async () => structuredClone(fit) as any
      )
      split = vi.spyOn(GarminService, 'splitWholeFiles').mockResolvedValue()
      const session = (sport: string, min: number, avg_power?: number) => ({
        sport,
        start_time: at(min),
        total_timer_time: 600,
        total_elapsed_time: 600,
        avg_power
      })
      fit.sessions = [session('swimming', -12), session('cycling', 0, 200)]
      fit.records = [-11, 1, 2].map((min) => ({ timestamp: at(min), heart_rate: 120 + min }))
    })

    afterEach(() => {
      delete (summary as any).parentSummaryId
      delete (summary as any).isParent
    })
    let split: ReturnType<typeof vi.spyOn>
    const lastStreams = () => (streamUpsert.mock.calls.at(-1) as any)[1]

    it.each([[['summary', 'fit']], [['fit', 'summary', 'fit']]] as (keyof typeof steps)[][][])(
      'stores only the session of a part for %s',
      async (order) => {
        Object.assign(summary, { parentSummaryId: 900 })
        for (const step of order) await steps[step]()
        expect(row).toMatchObject({ averageWatts: 200 })
        expect(lastStreams().heartrate).toEqual([121, 122])
      }
    )

    it('undoes a merge from before the summary only once', async () => {
      await steps.fit()
      Object.assign(row!, { isDuplicate: true, duplicateOf: 'other', plannedWorkoutId: 'plan-1' })
      Object.assign(summary, { parentSummaryId: 900 })
      await steps.summary()
      expect(row).toMatchObject({ isDuplicate: false, duplicateOf: null })
      expect((prismaMock as any).plannedWorkout.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: expect.objectContaining({ id: 'plan-1' }),
        data: { completed: true, completionStatus: 'COMPLETED' }
      })

      Object.assign(row!, { isDuplicate: true, duplicateOf: 'other' })
      await steps.summary()
      expect(row).toMatchObject({ isDuplicate: true, duplicateOf: 'other' })
    })

    it('replaces the training load of another session', async () => {
      Object.assign(fit.sessions[0], { training_stress_score: 90 })
      await steps.fit()
      expect(row).toMatchObject({ tss: 90 })
      Object.assign(summary, { parentSummaryId: 900 })
      await steps.summary()
      expect(row!.tss).toBeNull()
    })

    it('keeps a corrected training load when it replaces another session', async () => {
      await steps.fit()
      Object.assign(row!, { tss: 40, manuallyEditedFields: ['tss', 'trainingLoad'] })
      Object.assign(summary, { parentSummaryId: 900 })
      await steps.summary()
      expect(row).toMatchObject({ tss: 40 })
    })

    it('keeps power that is already known when the file has none', async () => {
      Object.assign(summary, { parentSummaryId: 900 })
      await steps.summary()
      Object.assign(row!, power)
      delete fit.sessions[1].avg_power
      await steps.fit()
      expect(row).toMatchObject(power)
    })

    it('splits the file on the next summary when the first try failed', async () => {
      const { workoutStreamRepository } =
        await import('../../../../../server/utils/repositories/workoutStreamRepository')
      vi.spyOn(workoutStreamRepository, 'findExtrasMetaByWorkoutIds').mockImplementation(
        async () => new Map([['workout-1', lastStreams().extrasMeta]])
      )
      await steps.fit()
      Object.assign(summary, { parentSummaryId: 900 })
      const fitModule = await import('../../../../../server/utils/fit')
      vi.mocked(fitModule.parseFitFile).mockRejectedValueOnce(new Error('timeout'))
      await steps.summary()
      expect(lastStreams().heartrate).toHaveLength(3)
      await steps.summary()
      expect(lastStreams().heartrate).toEqual([121, 122])
      await steps.summary()
      expect(streamUpsert).toHaveBeenCalledTimes(2)
    })

    it('splits the file of the whole as soon as it and the summary are there', async () => {
      Object.assign(summary, { isParent: true })
      await steps.summary()
      expect(split).toHaveBeenCalledTimes(1)
      await steps.fit()
      expect(split).toHaveBeenCalledTimes(2)
      // The file is stored already, so there is nothing new to split.
      await steps.fit()
      expect(split).toHaveBeenCalledTimes(2)
    })

    it('does not look for parts of an ordinary activity', async () => {
      await steps.summary()
      await steps.fit()
      expect(split).not.toHaveBeenCalled()
    })

    it('gives parts without streams their session of the file of the whole', async () => {
      const { workoutStreamRepository } =
        await import('../../../../../server/utils/repositories/workoutStreamRepository')
      vi.spyOn(workoutStreamRepository, 'findExtrasMetaByWorkoutIds').mockResolvedValue(
        new Map([['split-before', {}]])
      )
      vi.mocked(workoutStreamRepository.existsByWorkoutId).mockResolvedValue(false)
      const part = (id: string, min: number) => ({
        id,
        externalId: id,
        date: at(min),
        rawJson: { parentSummaryId: 900 }
      })
      const update = vi.fn(async ({ where, data }: any) => ({ ...where, ...data }))
      Object.assign((prismaMock as any).workout, {
        findMany: vi.fn(async () => [
          part('swim', -12),
          part('change', -5),
          part('ride', 0),
          part('split-before', 0)
        ]),
        update
      })
      const file = { id: 'file-1', fileData: Buffer.from('fit'), workout: { externalId: '900' } }
      Object.assign((prismaMock as any).fitFile, {
        findMany: vi.fn(async () => [file]),
        findUnique: vi.fn(async () => file)
      })

      split.mockRestore()
      await GarminService.splitWholeFiles('user-1')

      const stored = streamUpsert.mock.calls.map(([id, data]: any) => [id, data.heartrate])
      expect(stored).toEqual([
        ['swim', [109]],
        ['change', []],
        ['ride', [121, 122]]
      ])
      expect(update).toHaveBeenCalledTimes(1)
      expect(update).toHaveBeenCalledWith({
        where: { id: 'ride' },
        data: expect.objectContaining({ averageWatts: 200 })
      })
    })

    it('keeps a summary that was stored during the download', async () => {
      Object.assign(summary, { parentSummaryId: 900 })
      const garmin = await import('../../../../../server/utils/garmin')
      vi.mocked(garmin.fetchGarminActivityFileByCallbackUrl).mockImplementationOnce(async () => {
        await steps.summary()
        return Buffer.from('fit')
      })
      await steps.fit()
      expect(row).toMatchObject({ rawJson: { parentSummaryId: 900 }, averageWatts: 200 })
      expect(lastStreams().heartrate).toEqual([121, 122])
    })

    it.each([
      ['a short transition', 45_000, 'transition'],
      ['a start that fits no session', 5 * 60_000, 'swimming']
    ])('stores nothing of another sport for %s', async (_, gap, sport) => {
      Object.assign(summary, { parentSummaryId: 900 })
      const first = { ...fit.sessions[0], sport, start_time: new Date(1700000000000) }
      fit.sessions = [first, { ...fit.sessions[1], start_time: new Date(1700000000000 + gap) }]
      if (sport !== 'transition') first.start_time = new Date(1700000000000 - gap)
      await steps.summary()
      await steps.fit()
      expect(row!.averageWatts ?? null).toBeNull()
      expect(lastStreams().heartrate).toEqual([])
    })

    it.each([[['summary', 'fit']], [['fit', 'summary']]] as (keyof typeof steps)[][][])(
      'takes no power of a single session for the whole for %s',
      async (order) => {
        fit.sessions.reverse()
        Object.assign(summary, { isParent: true })
        for (const step of order) await steps[step]()
        expect(row!.averageWatts ?? null).toBeNull()
        expect(lastStreams().heartrate).toHaveLength(3)
      }
    )
  })

  it('keeps existing power when the FIT file has none', async () => {
    await steps.summary()
    Object.assign(row!, power)
    fit.sessions[0] = { sport: 'cycling', total_timer_time: 1800, avg_power: 0 }
    await steps.fit()
    expect(row).toMatchObject({ ...power, title: 'Evening ride' })
  })

  it('adds no power values when neither side has any', async () => {
    await steps.summary()
    fit.sessions[0] = { sport: 'cycling', total_timer_time: 1800 }
    await steps.fit()
    expect(Object.keys(row!)).not.toEqual(expect.arrayContaining(['averageWatts']))
    expect(row).not.toHaveProperty('normalizedPower')
  })
})

it('accepts a corrected Garmin night with zero REM', async () => {
  const { wellnessRepository } =
    await import('../../../../../server/utils/repositories/wellnessRepository')
  const write = vi.spyOn(wellnessRepository, 'upsert').mockResolvedValue({} as any)
  await GarminService.processSleep('u', [
    { calendarDate: '2026-03-29', durationInSeconds: 28800, remSleepInSeconds: 0 }
  ])
  expect(write.mock.calls.at(-1)?.[3].sleepRemSecs).toBe(0)
  write.mockRestore()
})

it('converts the entire Garmin stress scale before wellness normalization', async () => {
  const { wellnessRepository } =
    await import('../../../../../server/utils/repositories/wellnessRepository')
  const write = vi.spyOn(wellnessRepository, 'upsert').mockResolvedValue({} as any)
  try {
    await GarminService.processWellness(
      'u',
      [0, 10, 11, 55, 100, -1, null].map((averageStressLevel) => ({
        calendarDate: '2026-03-29',
        averageStressLevel
      }))
    )
    expect(write.mock.calls.slice(-7).map((call) => call[3].stress)).toEqual([
      0,
      1,
      1,
      6,
      10,
      null,
      null
    ])
  } finally {
    write.mockRestore()
  }
})

describe('GarminService.processActivities without a duration', () => {
  const store = async (record: Record<string, unknown>, storedDuration?: number) => {
    const findUnique = vi
      .fn()
      .mockResolvedValue(storedDuration === undefined ? null : { durationSec: storedDuration })
    ;(prismaMock as any).workout = { findUnique }
    ;(prismaMock as any).fitFile = { findUnique: vi.fn().mockResolvedValue({ id: 'file-1' }) }
    const { workoutRepository } =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const { workoutStreamRepository } =
      await import('../../../../../server/utils/repositories/workoutStreamRepository')
    vi.spyOn(workoutStreamRepository, 'existsByWorkoutId').mockResolvedValue(true)
    const upsert = vi
      .spyOn(workoutRepository, 'upsert')
      .mockClear()
      .mockResolvedValue({ record: { id: 'workout-1' } as any, isNew: true })
    const activity = { summaryId: 'a1', startTimeInSeconds: 1700000000, activityType: 'RUNNING' }
    await GarminService.processActivities('user-1', [{ ...activity, ...record }], { id: 'int-1' })
    return upsert.mock.calls.map(([, , , data]) => data.durationSec)
  }

  it('takes the time from the distance and the average speed', async () => {
    const entered = { manual: true, distanceInMeters: 6000, averageSpeedInMetersPerSecond: 2.5 }
    expect(await store(entered)).toEqual([2400])
  })

  it('keeps the stored duration', async () => {
    expect(await store({ activityName: 'New name' }, 1800)).toEqual([1800])
  })

  it('leaves out an activity that has no duration yet', async () => {
    expect(await store({ manual: true })).toEqual([])
  })
})

it('writes the parts of a day from one Garmin delivery at once', async () => {
  const { wellnessRepository } =
    await import('../../../../../server/utils/repositories/wellnessRepository')
  const upsert = vi
    .spyOn(wellnessRepository, 'upsert')
    .mockClear()
    .mockResolvedValue({ record: {} as any, isNew: false, isChanged: true })
  vi.spyOn(wellnessRepository, 'getByDate').mockResolvedValue({
    rawJson: { garminRespiration: { 1: { sum: 10, count: 1 }, 2: { sum: 99, count: 1 } } }
  } as any)
  const part = (calendarDate: string, startTimeInSeconds: number, value: number) => ({
    calendarDate,
    startTimeInSeconds,
    timeOffsetEpochToBreaths: { 0: value }
  })

  await GarminService.processRespiration('user-1', [
    part('2026-12-28', 2, 14),
    part('2026-12-29', 4, 20),
    part('2026-12-28', 3, 18)
  ])

  expect(upsert.mock.calls.map(([, date, data]) => [date, data.respiration])).toEqual([
    [new Date('2026-12-28'), 14],
    [new Date('2026-12-29'), 43]
  ])
})
