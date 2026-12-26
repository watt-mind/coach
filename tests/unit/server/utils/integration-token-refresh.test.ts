import type { Integration } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchUltrahumanDaily } from '../../../../server/utils/ultrahuman'
import { fetchWahooWorkouts } from '../../../../server/utils/wahoo'
import { fetchRouvyActivities } from '../../../../server/utils/rouvy'
import {
  fetchWhoopRecoveryBySleepId,
  fetchWhoopSleep,
  fetchWhoopWorkout,
  fetchWhoopWorkouts
} from '../../../../server/utils/whoop'
import { fetchOuraData } from '../../../../server/utils/oura'
import { fetchFitbitFoodGoals } from '../../../../server/utils/fitbit'
import { fetchStravaActivities } from '../../../../server/utils/strava'
import { fetchWithingsMeasures } from '../../../../server/utils/withings'
import { fetchGarminData, GarminAuthorizationRejectedError } from '../../../../server/utils/garmin'
import {
  IntegrationAuthError,
  IntegrationProviderError
} from '../../../../server/utils/integration-errors'

const db = vi.hoisted(() => ({ row: {} as Record<string, unknown>, lockWaitMs: 0 }))

vi.mock('../../../../server/utils/db', () => {
  const integration = {
    findUnique: async () => ({ ...db.row }),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(db.row, data)
      return { ...db.row }
    }
  }
  let queue: Promise<unknown> = Promise.resolve()
  return {
    prisma: {
      integration,
      // One transaction at a time, as with the row lock.
      $transaction: (run: (tx: unknown) => Promise<unknown>) => {
        const $queryRaw = async () => {
          if (db.lockWaitMs) vi.setSystemTime(Date.now() + db.lockWaitMs)
          return []
        }
        const result = queue.then(() => run({ $queryRaw, integration }))
        queue = result.catch(() => undefined)
        return result
      }
    }
  }
})

const start = new Date('2026-12-01')
const end = new Date('2026-12-20')
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const stale = () => ({ ...db.row }) as unknown as Integration

/** A provider that accepts each refresh token once and only the newest access token. */
function rotatingProvider(respond: (url: URL) => Response) {
  let count = 0
  const refreshes: string[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/token') || url.pathname.endsWith('/v2/oauth2')) {
      const body = String(init.body)
      const token = body.startsWith('{')
        ? JSON.parse(body).refresh_token
        : new URLSearchParams(body).get('refresh_token')
      refreshes.push(token)
      if (token !== `refresh-${count}`) {
        return url.pathname.endsWith('/v2/oauth2')
          ? json({ status: 401 })
          : json({ error: 'invalid_grant' }, 400)
      }
      count++
      if (url.pathname.endsWith('/v2/oauth2')) {
        return json({
          status: 0,
          body: {
            access_token: `access-${count}`,
            refresh_token: `refresh-${count}`,
            expires_in: 3600
          }
        })
      }
      return json({
        access_token: `access-${count}`,
        refresh_token: `refresh-${count}`,
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        scope: 'nutrition',
        user_id: 'fitbit-user'
      })
    }
    const headers = (init?.headers ?? {}) as Record<string, string>
    const auth = headers.Authorization ?? `Bearer ${url.searchParams.get('access_token')}`
    if (auth === `Bearer access-${count}` && count > 0) return respond(url)
    return url.hostname.includes('withings') ? json({ status: 401 }) : json({}, 401)
  })
  return refreshes
}

beforeEach(() => {
  db.lockWaitMs = 0
  db.row = {
    id: 'integration-1',
    accessToken: 'access-0',
    refreshToken: 'refresh-0',
    expiresAt: new Date(0),
    scope: null,
    syncStatus: 'SUCCESS'
  }
  vi.stubEnv('WITHINGS_MIN_REQUEST_INTERVAL_MS', '0')
  for (const name of [
    'WHOOP',
    'WAHOO',
    'ROUVY',
    'ULTRAHUMAN',
    'OURA',
    'FITBIT',
    'STRAVA',
    'WITHINGS',
    'GARMIN'
  ]) {
    vi.stubEnv(`${name}_CLIENT_ID`, 'id')
    vi.stubEnv(`${name}_CLIENT_SECRET`, 'secret')
  }
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {})
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('providers with rotating refresh tokens', () => {
  const requests: Array<[string, (integration: Integration) => Promise<unknown>]> = [
    ['whoop', (i) => fetchWhoopWorkouts(i, start, end)],
    ['wahoo', (i) => fetchWahooWorkouts(i)],
    ['rouvy', (i) => fetchRouvyActivities(i)],
    ['ultrahuman', (i) => fetchUltrahumanDaily(i, start)],
    ['fitbit', (i) => fetchFitbitFoodGoals(i)],
    ['strava', (i) => fetchStravaActivities(i, start, end)],
    ['withings', (i) => fetchWithingsMeasures(i, start, end)],
    ['oura', (i) => fetchOuraData(i, 'daily_sleep', start, end)],
    ['garmin', (i) => fetchGarminData(i, 'https://apis.garmin.com/wellness-api/rest/dailies')]
  ]

  it.each(requests)('%s uses a refresh token once', async (_name, request) => {
    const refreshes = rotatingProvider((url) =>
      url.hostname.includes('strava')
        ? json([])
        : url.hostname.includes('withings')
          ? json({ status: 0, body: { measuregrps: [] } })
          : json({ records: [], workouts: [], activities: [], data: [], goals: {} })
    )
    const integrationA = stale()
    const integrationB = stale()

    await Promise.all([request(integrationA), request(integrationB)])
    await request(stale())

    expect(refreshes).toEqual(['refresh-0'])
    expect(db.row).toMatchObject({ refreshToken: 'refresh-1', syncStatus: 'SUCCESS' })
  })

  it.each([
    ['oura', (i: Integration) => fetchOuraData(i, 'daily_sleep', start, end)],
    [
      'garmin',
      (i: Integration) => fetchGarminData(i, 'https://apis.garmin.com/wellness-api/rest/dailies')
    ],
    ['withings', (i: Integration) => fetchWithingsMeasures(i, start, end)],
    ['fitbit', (i: Integration) => fetchFitbitFoodGoals(i)],
    ['strava', (i: Integration) => fetchStravaActivities(i, start, end)]
  ])('%s sends no refresh after a long wait for the lock', async (_name, request) => {
    const refreshes = rotatingProvider(() => json({}))
    vi.useFakeTimers({ toFake: ['Date'] })
    db.lockWaitMs = 11_000

    await expect(request(stale())).rejects.toThrow('Not enough time')
    expect(refreshes).toEqual([])
    expect(db.row).toMatchObject({ refreshToken: 'refresh-0', syncStatus: 'SUCCESS' })
    vi.useRealTimers()
  })

  it.each([
    ['fitbit', (i: Integration) => fetchFitbitFoodGoals(i)],
    ['strava', (i: Integration) => fetchStravaActivities(i, start, end)],
    ['withings', (i: Integration) => fetchWithingsMeasures(i, start, end)],
    ['oura', (i: Integration) => fetchOuraData(i, 'daily_sleep', start, end)],
    [
      'garmin',
      (i: Integration) => fetchGarminData(i, 'https://apis.garmin.com/wellness-api/rest/dailies')
    ]
  ])('%s does not mark reconnect required on a provider 503 or timeout', async (_name, request) => {
    vi.stubGlobal('fetch', async () => json({ status: 503, error: 'unavailable' }, 503))
    await expect(request(stale())).rejects.toThrow()
    expect(db.row).toMatchObject({ refreshToken: 'refresh-0', syncStatus: 'SUCCESS' })

    vi.stubGlobal('fetch', async () => {
      throw new DOMException('timed out', 'TimeoutError')
    })
    await expect(request(stale())).rejects.toThrow()
    expect(db.row).toMatchObject({ refreshToken: 'refresh-0', syncStatus: 'SUCCESS' })
  })

  it('Garmin records a revoked authorization without affecting newer credentials', async () => {
    rotatingProvider(() => json({}))
    db.row.refreshToken = 'revoked'

    await expect(
      fetchGarminData(stale(), 'https://apis.garmin.com/wellness-api/rest/dailies')
    ).rejects.toBeInstanceOf(GarminAuthorizationRejectedError)
    expect(db.row).toMatchObject({
      syncStatus: 'FAILED',
      errorMessage: expect.stringContaining('reconnect Garmin')
    })
  })

  it('sends a rejected refresh token once, until the athlete reconnects or time has passed', async () => {
    const refreshes = rotatingProvider(() => json([]))
    db.row.refreshToken = 'rejected-before'
    const url = 'https://apis.garmin.com/wellness-api/rest/dailies'
    const request = () => fetchGarminData(stale(), url)

    // Several webhooks of one connection at a time, and a later one.
    const results = await Promise.allSettled([request(), request(), request()])
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected'])
    await expect(request()).rejects.toBeInstanceOf(GarminAuthorizationRejectedError)
    expect(refreshes).toEqual(['rejected-before'])

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 })
    await expect(request()).rejects.toBeInstanceOf(GarminAuthorizationRejectedError)
    vi.useRealTimers()
    expect(refreshes).toHaveLength(2)

    db.row.refreshToken = 'refresh-0'
    await request()
    expect(refreshes).toEqual(['rejected-before', 'rejected-before', 'refresh-0'])
  })

  it('imports the recovery of a WHOOP sleep after the token expired', async () => {
    rotatingProvider((url) =>
      url.pathname.includes('/sleep/')
        ? json({ id: 's1', start: '2026-12-10T22:00:00Z' })
        : json({ records: [{ sleep_id: 's1' }] })
    )

    await expect(fetchWhoopRecoveryBySleepId(stale(), 's1')).resolves.toEqual({ sleep_id: 's1' })
  })

  it('sends no refresh after a long wait for the lock', async () => {
    const refreshes = rotatingProvider(() => json({}))
    vi.useFakeTimers({ toFake: ['Date'] })
    db.lockWaitMs = 11_000

    await expect(fetchUltrahumanDaily(stale(), start)).rejects.toThrow('Not enough time')
    expect(refreshes).toEqual([])
    vi.useRealTimers()
  })

  it('records a revoked authorization', async () => {
    rotatingProvider(() => json({}))
    db.row.refreshToken = 'revoked'

    await expect(fetchUltrahumanDaily(stale(), start)).rejects.toBeInstanceOf(IntegrationAuthError)
    expect(db.row).toMatchObject({
      syncStatus: 'FAILED',
      errorMessage: expect.stringContaining('reconnect')
    })
  })
})

describe('an unexpired token that the provider rejects', () => {
  beforeEach(() => {
    db.row.expiresAt = new Date('2100-01-01')
  })

  it.each([
    ['oura', () => fetchOuraData(stale(), 'daily_sleep', start, end)],
    ['ultrahuman', () => fetchUltrahumanDaily(stale(), start)],
    ['whoop', () => fetchWhoopWorkouts(stale(), start, end)]
  ])('%s refreshes it once and goes on', async (_name, request) => {
    const refreshes = rotatingProvider(() => json({ data: [], records: [] }))

    await request()
    expect(refreshes).toEqual(['refresh-0'])
  })

  it.each([
    ['oura', () => fetchOuraData(stale(), 'daily_sleep', start, end)],
    ['ultrahuman', () => fetchUltrahumanDaily(stale(), start)]
  ])('%s reports a revoked authorization', async (_name, request) => {
    rotatingProvider(() => json({}))
    db.row.refreshToken = 'revoked'

    await expect(request()).rejects.toBeInstanceOf(IntegrationAuthError)
  })

  it('skips an Oura endpoint that stays closed, and does not refresh for an ungranted scope', async () => {
    const refreshes = rotatingProvider(() => json({}, 401))
    const denied = new Set<string>()

    await expect(fetchOuraData(stale(), 'workout', start, end, denied)).resolves.toEqual([])
    db.row.scope = 'daily'
    await expect(fetchOuraData(stale(), 'workout', start, end, denied)).resolves.toEqual([])

    expect([...denied]).toEqual(['workout'])
    expect(refreshes).toHaveLength(1)
  })
})

describe('fetchWhoopWorkouts', () => {
  beforeEach(() => {
    db.row.expiresAt = new Date('2100-01-01')
  })

  it('returns the pages before a failing one together with the error', async () => {
    rotatingProvider((url) =>
      url.searchParams.has('nextToken')
        ? json({}, 429)
        : json({ records: [{ id: 'w1' }], next_token: 'page-2' })
    )

    const result = await fetchWhoopWorkouts(stale(), start, end)

    expect(result.workouts).toEqual([{ id: 'w1' }])
    expect(result.error).toMatchObject({ statusCode: 429 })
  })

  it('tells a missing scope from a failure', async () => {
    rotatingProvider(() => json({}, 403))

    await expect(fetchWhoopWorkouts(stale(), start, end)).resolves.toEqual({
      workouts: [],
      denied: true
    })
  })

  it('returns null from fetchWhoopWorkout and fetchWhoopSleep only on 404, and throws on 429/502', async () => {
    vi.stubGlobal('fetch', async () => json({}, 404))
    await expect(fetchWhoopWorkout(stale(), 'w1')).resolves.toBeNull()
    await expect(fetchWhoopSleep(stale(), 's1')).resolves.toBeNull()

    vi.stubGlobal('fetch', async () => json({}, 429))
    await expect(fetchWhoopWorkout(stale(), 'w1')).rejects.toBeInstanceOf(IntegrationProviderError)

    vi.stubGlobal('fetch', async () => json({}, 502))
    await expect(fetchWhoopSleep(stale(), 's1')).rejects.toBeInstanceOf(IntegrationProviderError)
  })
})
