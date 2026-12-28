import type { Integration } from '@prisma/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  fetchPolarSleep,
  listPolarExercises,
  normalizePolarExercise,
  normalizePolarNightlyRecharge,
  normalizePolarSleep,
  type PolarExercise,
  type PolarNightlyRecharge,
  type PolarSleep
} from '../../../../server/utils/polar'
import {
  IntegrationAuthError,
  IntegrationProviderError
} from '../../../../server/utils/integration-errors'

afterEach(() => vi.unstubAllGlobals())

describe('normalizePolarExercise', () => {
  it.each([
    ['2026-12-24T00:30:00', 180, '2026-12-23T21:30:00.000Z'],
    ['2026-12-24T00:30:00', -300, '2026-12-24T05:30:00.000Z'],
    ['2026-12-24T00:30:00', undefined, '2026-12-24T00:30:00.000Z'],
    ['2026-12-24T00:30:00Z', 180, '2026-12-24T00:30:00.000Z'],
    ['2026-12-24T00:30:00+03:00', 180, '2026-12-23T21:30:00.000Z']
  ])('stores %s with offset %s as %s', (start_time, start_time_utc_offset, expected) => {
    const exercise = {
      id: 'e1',
      sport: 'RUNNING',
      duration: 'PT1H',
      start_time,
      start_time_utc_offset
    } as PolarExercise

    expect(normalizePolarExercise(exercise, 'user-1').date.toISOString()).toBe(expected)
  })
})

describe('normalizePolarSleep', () => {
  it.each([
    [1, 2],
    [3, 6],
    [5, 10],
    [6, null]
  ])('maps a Polar rating of %s to %s', (rating, quality) => {
    expect(
      normalizePolarSleep({ date: '2026-01-02', sleep_rating: rating } as PolarSleep, 'u')
        .sleepQuality
    ).toBe(quality)
  })
  it('counts the time asleep and its stages', () => {
    const sleep = {
      date: '2026-01-02',
      sleep_start_time: '2026-01-01T23:00:00+03:00',
      sleep_end_time: '2026-01-02T07:00:00+03:00',
      total_interruption_duration: 1800,
      deep_sleep: 5400,
      rem_sleep: 5400,
      light_sleep: 16200,
      sleep_score: 80,
      sleep_rating: 0
    } as PolarSleep

    expect(normalizePolarSleep(sleep, 'user-1')).toMatchObject({
      date: new Date('2026-01-02'),
      sleepSecs: 27000,
      sleepHours: 7.5,
      sleepDeepSecs: 5400,
      sleepAwakeSecs: 1800,
      sleepScore: 80,
      sleepQuality: null
    })
  })
})

describe('normalizePolarNightlyRecharge', () => {
  it.each([
    [{ nightly_recharge_status: 6, ans_charge: 0 }, 95],
    [{ nightly_recharge_status: 1, ans_charge: 0 }, 10],
    [{ nightly_recharge_status: 'GOOD', ans_charge: 0 }, 85],
    [{ ans_charge: 2 }, 60]
  ])('maps %j to a recovery score of %s', (fields, expected) => {
    const recharge = { date: '2026-01-02', ...fields } as PolarNightlyRecharge

    expect(normalizePolarNightlyRecharge(recharge, 'user-1').recoveryScore).toBe(expected)
  })
})

describe('Polar list requests', () => {
  const list = (status: number) => {
    vi.stubGlobal('fetch', async () => new Response(null, { status }))
    return listPolarExercises({ id: 'integration-1' } as Integration)
  }

  it('returns nothing only when Polar has no data', async () => {
    await expect(list(204)).resolves.toEqual([])
    await expect(list(401)).rejects.toBeInstanceOf(IntegrationAuthError)
    await expect(list(429)).rejects.toBeInstanceOf(IntegrationProviderError)
  })

  it('classifies fetchPolarSleep failures identically to list requests', async () => {
    const integration = { id: 'integration-1', accessToken: 'tok' } as Integration
    const url = 'https://www.polaraccesslink.com/v3/users/sleep/2026-01-02'

    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    await expect(fetchPolarSleep(integration, url)).resolves.toBeNull()

    vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }))
    await expect(fetchPolarSleep(integration, url)).rejects.toBeInstanceOf(IntegrationAuthError)

    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    await expect(fetchPolarSleep(integration, url)).rejects.toBeInstanceOf(IntegrationProviderError)
  })
})
