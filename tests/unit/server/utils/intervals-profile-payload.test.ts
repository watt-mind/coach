import type { Integration } from '@prisma/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createIntervalsEvent,
  fetchIntervalsAthleteProfile
} from '../../../../server/utils/intervals'

const integration = {
  id: 'integration-1',
  userId: 'user-1',
  accessToken: 'test-token',
  refreshToken: null,
  scope: 'CALENDAR:WRITE',
  externalUserId: 'i1'
} as Integration

const respond = (body: unknown) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status: 200 }))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchIntervalsAthleteProfile', () => {
  it('leaves out sport values that Intervals.icu does not have', async () => {
    vi.stubGlobal(
      'fetch',
      respond({ sportSettings: [{ id: 1, types: ['Run'], max_hr: 190, pace_zones: [] }] })
    )

    const profile = await fetchIntervalsAthleteProfile(integration)

    expect(profile.sportSettings[0]).toEqual({
      source: 'intervals',
      externalId: '1',
      types: ['Run'],
      maxHr: 190
    })
  })
})

describe('createIntervalsEvent', () => {
  it('sends the distance in metres and the expected duration in seconds', async () => {
    const fetchMock = respond({ id: 5 })
    vi.stubGlobal('fetch', fetchMock)

    await createIntervalsEvent(integration, {
      date: new Date('2026-05-01T00:00:00Z'),
      title: 'Half marathon',
      type: 'Run',
      priority: 'A',
      distance: 21.1,
      expectedDuration: 2
    })

    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toMatchObject({
      category: 'RACE_A',
      distance: 21100,
      moving_time: 7200
    })
  })
})
