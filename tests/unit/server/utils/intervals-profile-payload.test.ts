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

  it('converts pace_zones as percentages of threshold_pace and omits them without threshold_pace', async () => {
    vi.stubGlobal(
      'fetch',
      respond({
        sportSettings: [
          {
            id: 1,
            types: ['Run'],
            threshold_pace: 4.0,
            pace_zones: [77.5, 87.7, 94.3, 100.0, 103.4, 111.5, 999.0],
            pace_zone_names: ['Z1', 'Z2', 'Z3', 'Z4', 'Z5a', 'Z5b', 'Z5c']
          },
          {
            id: 2,
            types: ['Swim'],
            pace_zones: [80, 90, 100]
          }
        ]
      })
    )

    const profile = await fetchIntervalsAthleteProfile(integration)

    expect(profile.sportSettings[0]?.paceZones).toEqual([
      { min: 0, max: 3.1, name: 'Z1' },
      { min: 3.1, max: 3.508, name: 'Z2' },
      { min: 3.508, max: 3.772, name: 'Z3' },
      { min: 3.772, max: 4, name: 'Z4' },
      { min: 4, max: 4.136, name: 'Z5a' },
      { min: 4.136, max: 4.46, name: 'Z5b' },
      { min: 4.46, max: 39.96, name: 'Z5c' }
    ])
    expect(profile.sportSettings[1]).not.toHaveProperty('paceZones')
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
