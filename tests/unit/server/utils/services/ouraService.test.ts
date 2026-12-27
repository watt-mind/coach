import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '@prisma/client'

import {
  clearOuraUnauthorizedEndpointCache,
  fetchOuraDailySpO2,
  hasOuraScope,
  parseOuraScope
} from '../../../../../server/utils/oura'
import { OuraService } from '../../../../../server/utils/services/ouraService'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'

const { prismaMock, getUserTimezone } = vi.hoisted(() => ({
  prismaMock: {
    integration: {
      findUnique: vi.fn(),
      update: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    }
  },
  getUserTimezone: vi.fn(async () => 'UTC')
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    upsert: vi.fn().mockResolvedValue({
      record: { id: 'w1', date: new Date(), weight: null, bodyFat: null, rawJson: {} }
    })
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: {
    recordWellnessMetrics: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn()
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))

vi.mock('../../../../../server/utils/services/wellness-analysis', () => ({
  triggerReadinessCheckIfNeeded: vi.fn()
}))

function makeIntegration(overrides: Partial<Integration> = {}): Integration {
  return {
    id: 'int-oura-1',
    userId: 'user-1',
    provider: 'oura',
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    externalUserId: 'oura-user',
    scope: null,
    lastSyncAt: null,
    syncStatus: 'SUCCESS',
    errorMessage: null,
    initialSyncCompleted: true,
    ingestWorkouts: false,
    settings: { ingestWellness: true },
    ...overrides
  } as Integration
}

describe('Oura scope helpers', () => {
  it('parses space-delimited Oura scopes', () => {
    expect(parseOuraScope('email personal daily spo2Daily')).toEqual(
      new Set(['email', 'personal', 'daily', 'spo2Daily'])
    )
  })

  it('detects spo2Daily when present on the integration', () => {
    expect(hasOuraScope(makeIntegration({ scope: 'daily spo2Daily' }), 'spo2Daily')).toBe(true)
    expect(hasOuraScope(makeIntegration({ scope: 'daily workout' }), 'spo2Daily')).toBe(false)
    expect(hasOuraScope(makeIntegration({ scope: null }), 'spo2Daily')).toBe(false)
  })
})

describe('fetchOuraDailySpO2', () => {
  const fetchMock = vi.fn()
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

  beforeEach(() => {
    clearOuraUnauthorizedEndpointCache()
    fetchMock.mockReset()
    warnSpy.mockClear()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('skips the API call when stored scope lacks spo2Daily', async () => {
    const result = await fetchOuraDailySpO2(
      makeIntegration({ scope: 'email personal daily' }),
      new Date('2026-07-01T00:00:00.000Z'),
      new Date('2026-07-01T00:00:00.000Z')
    )

    expect(result).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('handles 401 for daily_spo2 silently and does not warn again on retry', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'unauthorized'
    })

    const integration = makeIntegration({ scope: null })
    const start = new Date('2026-07-01T00:00:00.000Z')
    const end = new Date('2026-07-01T00:00:00.000Z')

    await expect(fetchOuraDailySpO2(integration, start, end)).resolves.toEqual([])
    await expect(fetchOuraDailySpO2(integration, start, end)).resolves.toEqual([])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('fetches SpO2 when spo2Daily scope is granted', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ day: '2026-07-01', spo2_percentage: { average: 97.5 } }]
      })
    })

    const result = await fetchOuraDailySpO2(
      makeIntegration({ scope: 'daily spo2Daily' }),
      new Date('2026-07-01T00:00:00.000Z'),
      new Date('2026-07-01T00:00:00.000Z')
    )

    expect(result).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('daily_spo2')
  })
})

describe('OuraService.syncDay SpO2 scope gating', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    clearOuraUnauthorizedEndpointCache()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    prismaMock.integration.findUnique.mockReset()
    prismaMock.user.findUnique.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('does not call daily_spo2 when integration scope omits spo2Daily', async () => {
    prismaMock.integration.findUnique.mockResolvedValue(
      makeIntegration({ scope: 'email personal daily heartrate workout' })
    )
    prismaMock.user.findUnique.mockResolvedValue({ weightUnits: 'kg' })

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [] })
    })

    await OuraService.syncDay('user-1', new Date('2026-07-01T12:00:00.000Z'))

    const calledUrls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(calledUrls.some((url) => url.includes('daily_spo2'))).toBe(false)
    expect(calledUrls.some((url) => url.includes('personal_info'))).toBe(false)
  })

  it('queries with an exclusive next-day end_date, filters by target day, and does not overwrite weight from personal_info', async () => {
    prismaMock.integration.findUnique.mockResolvedValue(
      makeIntegration({ scope: 'daily workout', ingestWorkouts: false })
    )
    vi.mocked(wellnessRepository.upsert).mockClear()

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/daily_sleep')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              { day: '2026-07-02', score: 99 },
              { day: '2026-07-01', score: 82 }
            ]
          })
        }
      }
      if (url.includes('/sleep?')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              { day: '2026-07-01', type: 'long_sleep', average_hrv: 61, lowest_heart_rate: 48 },
              { day: '2026-07-02', type: 'long_sleep', average_hrv: 99, lowest_heart_rate: 39 }
            ]
          })
        }
      }
      return { ok: true, json: async () => ({ data: [] }) }
    })

    await OuraService.syncDay('user-1', new Date('2026-07-01T12:00:00.000Z'))

    const calledUrls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(calledUrls.some((url) => url.includes('personal_info'))).toBe(false)
    for (const url of calledUrls) {
      expect(url).toContain('start_date=2026-07-01')
      expect(url).toContain('end_date=2026-07-02')
    }

    const upserted = vi.mocked(wellnessRepository.upsert).mock.calls[0]![2] as any
    expect(upserted.sleepScore).toBe(82)
    expect(upserted.hrv).toBe(61)
    expect(upserted.weight).toBeNull()
  })

  it.each([200, 401, 403, 404, 429])(
    'resolves a late sleep update before syncing days, HTTP %i',
    async (status) => {
      const fetchObject = vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({ day: '2026-12-22' }), { status }))
      vi.stubGlobal('fetch', fetchObject)
      const sync = vi.spyOn(OuraService, 'syncDay').mockResolvedValue(undefined)
      prismaMock.integration.findUnique.mockResolvedValue(makeIntegration())
      try {
        const job = OuraService.processWebhookEvent('user-1', 'update', {
          data_type: 'daily_sleep',
          object_id: 'abc'
        })
        if (status === 429) await expect(job).rejects.toThrow(/429/)
        else await job
        expect(fetchObject).toHaveBeenCalledTimes(1)
        expect(fetchObject.mock.calls[0]![0]).toContain('/daily_sleep/abc')
        expect(sync).toHaveBeenCalledTimes(
          status === 200 ? 1 : [401, 403, 404].includes(status) ? 3 : 0
        )
        if (status === 200) expect(sync).toHaveBeenCalledWith('user-1', new Date('2026-12-22'))
      } finally {
        sync.mockRestore()
      }
    }
  )

  it('anchors webhook sync on the athlete local day rather than UTC', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-01T16:30:00.000Z'), toFake: ['Date'] })
    getUserTimezone.mockResolvedValueOnce('Asia/Tokyo') // 2026-07-02 01:30 JST
    const syncDaySpy = vi.spyOn(OuraService, 'syncDay').mockResolvedValue(undefined)
    prismaMock.integration.findUnique.mockResolvedValue(makeIntegration())

    try {
      await OuraService.processWebhookEvent('user-1', 'daily_sleep.update', {})
      const syncedDays = syncDaySpy.mock.calls.map(([, d]) => d.toISOString().slice(0, 10))
      expect(syncedDays).toEqual(['2026-06-30', '2026-07-01', '2026-07-02'])
    } finally {
      syncDaySpy.mockRestore()
      vi.useRealTimers()
    }
  })
})

it('retains VO2 max on an otherwise empty day', async () => {
  const { normalizeOuraWellness } = await import('../../../../../server/utils/oura')
  expect(
    normalizeOuraWellness(null, null, null, [], 'u', new Date(), { vo2max: { vo2_max: 51 } })
      ?.vo2max
  ).toBe(51)
})
