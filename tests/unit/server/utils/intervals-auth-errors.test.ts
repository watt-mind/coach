import type { Integration } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IntegrationAuthError } from '../../../../server/utils/integration-errors'
import {
  fetchIntervalsAthleteProfile,
  fetchIntervalsPlannedWorkouts,
  fetchIntervalsWellness,
  fetchIntervalsWorkouts
} from '../../../../server/utils/intervals'

const integration = {
  id: 'integration-1',
  userId: 'user-1',
  accessToken: 'test-token',
  refreshToken: null,
  scope: 'ACTIVITY:READ',
  externalUserId: 'i1'
} as Integration

const day = new Date('2026-01-01T00:00:00Z')

const fetchers = [
  ['wellness', () => fetchIntervalsWellness(integration, day, day)],
  ['planned workouts', () => fetchIntervalsPlannedWorkouts(integration, day, day)],
  ['activities', () => fetchIntervalsWorkouts(integration, day, day)],
  ['athlete profile', () => fetchIntervalsAthleteProfile(integration)]
] as const

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe.each(fetchers)('Intervals.icu %s authorization errors', (_name, run) => {
  it.each([
    [401, 'AUTH_REVOKED'],
    [403, 'AUTH_MISSING']
  ])('classifies %i as %s', async (status, code) => {
    fetchMock.mockResolvedValue(new Response('denied', { status }))
    const error = await run().catch((error: unknown) => error)
    expect(error).toBeInstanceOf(IntegrationAuthError)
    expect(error).toMatchObject({
      provider: 'intervals',
      integrationId: 'integration-1',
      statusCode: status,
      code,
      message: expect.stringContaining('reconnect Intervals.icu')
    })
  })

  it('leaves other statuses unclassified', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }))
    const error = await run().catch((error: unknown) => error)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(IntegrationAuthError)
  })
})
