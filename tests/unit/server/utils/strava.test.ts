import type { Integration } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import {
  IntegrationAuthError,
  IntegrationProviderError
} from '../../../../server/utils/integration-errors'
import {
  checkStravaActivity,
  checkStravaAuthorization,
  fetchStravaActivityDetails,
  fetchStravaActivityStreams,
  refreshStravaToken,
  StravaStreamsError
} from '../../../../server/utils/strava'

vi.mock('../../../../server/utils/db', () => {
  const integration = { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() }
  return {
    prisma: {
      integration,
      $transaction: vi.fn((callback: (tx: unknown) => unknown) =>
        callback({ $queryRaw: vi.fn().mockResolvedValue([]), integration })
      )
    }
  }
})

const integration = {
  id: 'integration-1',
  userId: 'user-1',
  accessToken: 'test-token',
  expiresAt: null
} as Integration

const fetchMock = vi.fn()
const streams = { time: { type: 'time', data: [0, 1] } }

function failure(status: number, body = '<html>' + 'x'.repeat(100_000)) {
  return new Response(body, { status, headers: { 'content-type': 'text/html' } })
}

// What Strava answers for a refresh token it no longer accepts
const REJECTED_TOKEN = JSON.stringify({
  message: 'Bad Request',
  errors: [{ resource: 'RefreshToken', field: 'refresh_token', code: 'invalid' }]
})

// Attach the rejection handler before advancing timers to avoid unhandled rejections.
function capture() {
  return fetchStravaActivityStreams(integration, 42).catch((error: unknown) => error)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  vi.mocked(prisma.integration.updateMany).mockReset().mockResolvedValue({ count: 1 })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Strava activity streams', () => {
  it('preserves successful data and request parameters', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(streams)))
    await expect(fetchStravaActivityStreams(integration, 42, ['time'])).resolves.toEqual(streams)
    expect(fetchMock).toHaveBeenCalledWith(
      'https://www.strava.com/api/v3/activities/42/streams?keys=time&key_by_type=true',
      { headers: { Authorization: 'Bearer test-token' } }
    )
    expect(prisma.integration.updateMany).not.toHaveBeenCalled()
  })

  it('recovers from 503 with exponential backoff without recording a failure', async () => {
    fetchMock
      .mockResolvedValueOnce(failure(503))
      .mockResolvedValueOnce(failure(502))
      .mockResolvedValueOnce(new Response(JSON.stringify(streams)))
    const result = capture()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toEqual(streams)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(prisma.integration.updateMany).not.toHaveBeenCalled()
  })

  it.each(['<html>' + 'secret'.repeat(100_000), '{"message":"different upstream content"}'])(
    'records exhausted 503 with bounded body-independent transient error (%#)',
    async (body) => {
      fetchMock.mockImplementation(() => Promise.resolve(failure(503, body)))
      const result = capture()
      await vi.runAllTimersAsync()
      const error = await result
      expect(error).toBeInstanceOf(StravaStreamsError)
      expect(error).toMatchObject({
        message: 'Strava Streams API error: 503',
        statusCode: 503,
        transient: true
      })
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(prisma.integration.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: integration.id, userId: integration.userId, provider: 'strava' },
        data: {
          syncStatus: 'FAILED',
          errorMessage:
            'Strava Streams API error: 503; streams unavailable for activity 42 after 3 attempts. Please retry later.'
        }
      })
    }
  )

  it.each([400, 401, 403, 404, 429])(
    'fails fast for %i and preserves the 404 caller contract',
    async (status) => {
      fetchMock.mockResolvedValue(failure(status))
      const error = await capture()
      expect(error).toMatchObject({
        message: `Strava Streams API error: ${status}`,
        transient: false
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(prisma.integration.updateMany).not.toHaveBeenCalled()
    }
  )

  it('retries even when discarding the failed response body rejects', async () => {
    const response = failure(503)
    vi.spyOn(response.body!, 'cancel').mockRejectedValue(new Error('stream cleanup failed'))
    fetchMock
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(new Response(JSON.stringify(streams)))
    const result = capture()
    await vi.runAllTimersAsync()
    expect(await result).toEqual(streams)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('preserves both provider and recording failures', async () => {
    const dbError = new Error('database unavailable')
    vi.mocked(prisma.integration.updateMany).mockRejectedValue(dbError)
    fetchMock.mockImplementation(() => Promise.resolve(failure(503)))
    const result = capture()
    await vi.runAllTimersAsync()
    const error = (await result) as AggregateError
    expect(error).toBeInstanceOf(AggregateError)
    expect(error.errors[0]).toMatchObject({ statusCode: 503, transient: true })
    expect(error.errors[1]).toBe(dbError)
  })
})

describe('Strava activity details', () => {
  it('keeps an HTML 502 body out of the exception and the log', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchMock.mockResolvedValue(
      new Response('<html><body>gateway page</body></html>', {
        status: 502,
        statusText: 'Bad Gateway'
      })
    )

    await expect(fetchStravaActivityDetails(integration, 42)).rejects.toThrow(
      new Error('Strava API error: 502 Bad Gateway')
    )
    expect(errorLog).toHaveBeenCalledWith('Strava API error:', '[HTML body omitted]')
    errorLog.mockRestore()
  })

  it('has nothing for an activity that Strava does not find', async () => {
    fetchMock.mockResolvedValue(new Response('{"message":"Record Not Found"}', { status: 404 }))

    await expect(fetchStravaActivityDetails(integration, 42)).resolves.toBeNull()
  })
})

describe('Strava token refresh', () => {
  const stored = { ...integration, refreshToken: 'test-refresh' } as Integration

  beforeEach(() => {
    vi.stubEnv('STRAVA_CLIENT_ID', 'client-id')
    vi.stubEnv('STRAVA_CLIENT_SECRET', 'client-secret')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(prisma.integration.findUnique).mockReset().mockResolvedValue(stored)
    vi.mocked(prisma.integration.update).mockReset()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function refreshFailure(status: number, expectMarkedFailed = false) {
    fetchMock.mockResolvedValue(
      expectMarkedFailed ? failure(status, REJECTED_TOKEN) : failure(status)
    )
    const error = await refreshStravaToken(stored).catch((error: unknown) => error)
    if (expectMarkedFailed) {
      expect(prisma.integration.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'integration-1' },
        data: {
          syncStatus: 'FAILED',
          errorMessage: 'Strava authorization expired or was revoked. Please reconnect Strava.'
        }
      })
    } else {
      expect(prisma.integration.update).not.toHaveBeenCalled()
    }
    expect(prisma.integration.updateMany).not.toHaveBeenCalled()
    return error
  }

  it.each([503, 597])('classifies %i as a provider error', async (status) => {
    const error = await refreshFailure(status)
    expect(error).toBeInstanceOf(IntegrationProviderError)
    expect(error).toMatchObject({ provider: 'strava', statusCode: status })
  })

  it('leaves the connection alone when Strava rejects our app credentials', async () => {
    fetchMock.mockResolvedValue(
      failure(401, JSON.stringify({ errors: [{ resource: 'Application', code: 'invalid' }] }))
    )
    const error = await refreshStravaToken(stored).catch((error: unknown) => error)
    expect(error).not.toBeInstanceOf(IntegrationAuthError)
    expect(prisma.integration.update).not.toHaveBeenCalled()
  })

  it.each([400, 401])('classifies %i as an authorization error', async (status) => {
    const error = await refreshFailure(status, true)
    expect(error).toBeInstanceOf(IntegrationAuthError)
    expect(error).toMatchObject({
      provider: 'strava',
      statusCode: status,
      message: expect.stringContaining('reconnect Strava')
    })
  })

  it.each([403, 429])('leaves %i unclassified', async (status) => {
    const error = await refreshFailure(status)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(IntegrationAuthError)
    expect(error).not.toBeInstanceOf(IntegrationProviderError)
  })

  it('stores the new tokens after a successful refresh', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ access_token: 'new-a', refresh_token: 'new-r', expires_at: 2_000_000_000 })
      )
    )
    await refreshStravaToken(stored)
    expect(prisma.integration.update).toHaveBeenCalledWith({
      where: { id: 'integration-1' },
      data: {
        accessToken: 'new-a',
        refreshToken: 'new-r',
        expiresAt: new Date(2_000_000_000 * 1000)
      }
    })
  })
})

describe('Strava event confirmation', () => {
  const checks = [
    ['activity', () => checkStravaActivity(integration, 42), '/activities/42'],
    ['authorization', () => checkStravaAuthorization(integration), '/athlete']
  ] as const

  it.each(checks)('reports the %s state Strava answers with', async (_name, check, path) => {
    for (const [status, state] of [
      [200, 'found'],
      [404, 'missing'],
      [401, 'unauthorized']
    ] as const) {
      fetchMock.mockResolvedValueOnce(failure(status, '{}'))
      await expect(check()).resolves.toBe(state)
    }
    expect(fetchMock.mock.calls[0]![0]).toBe(`https://www.strava.com/api/v3${path}`)
  })

  it.each([403, 429, 500, 503])('throws without a clear answer (%i)', async (status) => {
    fetchMock.mockResolvedValue(failure(status))
    await expect(checkStravaActivity(integration, 42)).rejects.toMatchObject({
      name: 'IntegrationProviderError',
      statusCode: status
    })
  })

  it('throws on a timeout', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'))
    await expect(checkStravaActivity(integration, 42)).rejects.toThrow('timed out')
    expect(fetchMock.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal)
  })

  describe('with an expired token', () => {
    const expired = {
      ...integration,
      refreshToken: 'test-refresh',
      expiresAt: new Date(0)
    } as Integration

    beforeEach(() => {
      vi.stubEnv('STRAVA_CLIENT_ID', 'client-id')
      vi.stubEnv('STRAVA_CLIENT_SECRET', 'client-secret')
      vi.spyOn(console, 'log').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(prisma.integration.findUnique).mockReset().mockResolvedValue(expired)
      vi.mocked(prisma.integration.update).mockReset()
    })
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    })

    it('uses the token of a concurrent refresh when its own is rejected', async () => {
      fetchMock
        .mockResolvedValueOnce(failure(400, REJECTED_TOKEN))
        .mockResolvedValueOnce(new Response('{}'))
      vi.mocked(prisma.integration.findUnique)
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce({ ...expired, accessToken: 'newer', refreshToken: 'rotated' })

      const state = checkStravaAuthorization(expired)
      await vi.runAllTimersAsync()

      await expect(state).resolves.toBe('found')
      expect(fetchMock.mock.lastCall![1].headers).toEqual({ Authorization: 'Bearer newer' })
    })

    it.each([400, 401])('treats a refresh rejected with %i as unauthorized', async (status) => {
      fetchMock.mockResolvedValue(failure(status, REJECTED_TOKEN))
      vi.mocked(prisma.integration.findUnique).mockResolvedValue(expired)
      const state = checkStravaAuthorization(expired)
      await vi.runAllTimersAsync()
      await expect(state).resolves.toBe('unauthorized')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it.each([429, 503])('throws when the refresh fails with %i', async (status) => {
      fetchMock.mockResolvedValue(failure(status))
      await expect(checkStravaAuthorization(expired)).rejects.toThrow()
    })
  })
})

it.each([
  ['VirtualRide', 'Ride'],
  ['GravelRide', 'Ride'],
  ['TrailRun', 'Run']
])('keeps %s and its sport family', async (variant, family) => {
  const { normalizeStravaSportType } = await import('../../../../server/utils/strava')
  const { sportFamily } = await import('../../../../shared/sport-family')
  const type = normalizeStravaSportType(variant, family)
  expect(type).toBe(variant)
  expect(sportFamily(type)).toBe(family)
})
