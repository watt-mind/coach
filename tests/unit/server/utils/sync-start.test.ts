import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getSyncStart } from '../../../../server/utils/sync-range'

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const requested = day('2026-03-23')
const start = (integration: Parameters<typeof getSyncStart>[0], from = requested) =>
  getSyncStart(integration, from, 'UTC')

describe('getSyncStart', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-03-30T12:00:00Z'), toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('reaches back a year while the first Intervals.icu import has not succeeded', () => {
    expect(start({ provider: 'intervals', initialSyncCompleted: false })).toEqual(day('2025-03-30'))
    expect(start({ provider: 'intervals', initialSyncCompleted: true })).toEqual(requested)
  })

  it('does not ask for the long window again when a later sync fails', () => {
    const failed = { provider: 'strava', lastSyncAt: day('2026-03-29'), syncStatus: 'FAILED' }
    expect(start(failed)).toEqual(requested)
  })

  it.each([
    ['strava', '2026-02-28'],
    ['whoop', '2025-12-30'],
    ['withings', '2025-12-30'],
    ['oura', '2025-12-30'],
    ['wahoo', '2025-12-30'],
    ['hevy', '2025-12-30'],
    ['liftosaur', '2025-12-30'],
    ['polar', '2025-12-30'],
    ['rouvy', '2026-02-28']
  ])('keeps the first window of %s until a sync has succeeded', (provider, expected) => {
    expect(start({ provider, lastSyncAt: null })).toEqual(day(expected))
    expect(start({ provider, lastSyncAt: new Date() })).toEqual(requested)
  })

  it('leaves Garmin and an already longer range alone', () => {
    expect(start({ provider: 'garmin', lastSyncAt: null })).toEqual(requested)
    expect(start({ provider: 'strava', lastSyncAt: null }, day('2025-01-01'))).toEqual(
      day('2025-01-01')
    )
  })
})
